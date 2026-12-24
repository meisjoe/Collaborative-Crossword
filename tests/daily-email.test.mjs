// The daily puzzle email: opt-in only, sent once per local day after 8 a.m.,
// skipped if you've already started today's daily, with a working unsubscribe link.
import { test, before } from "node:test";
import assert from "node:assert/strict";
import { createClient } from "@supabase/supabase-js";
import { execSync } from "node:child_process";
import { subjectsTo, clearMail } from "./mail.mjs";

const status = JSON.parse(execSync("npx supabase status -o json", { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }));
const service = createClient(status.API_URL, status.SERVICE_ROLE_KEY, { auth: { persistSession: false } });
const sql = (q) => execSync(`psql "${status.DB_URL}" -tA -v ON_ERROR_STOP=1`, { input: q, encoding: "utf8" }).trim();
const run = Date.now().toString(36);
const u = {};

// A time zone where it's between 9 a.m. and 10 p.m. right now, and one where it's before 8.
const zones = ["Pacific/Kiritimati", "Pacific/Auckland", "Asia/Tokyo", "Asia/Kolkata", "Europe/Berlin", "UTC", "America/New_York", "America/Los_Angeles", "Pacific/Honolulu", "Pacific/Pago_Pago"];
const hourIn = (tz) => Number(new Intl.DateTimeFormat("en-US", { timeZone: tz, hour: "numeric", hourCycle: "h23" }).format(new Date()));
const awake = zones.find((z) => hourIn(z) >= 9 && hourIn(z) <= 22);
const asleep = zones.find((z) => hourIn(z) < 7);

async function signUp(name) {
  const client = createClient(status.API_URL, status.ANON_KEY, { auth: { persistSession: false } });
  const email = `mail-${name}-${run}@example.com`;
  const { data, error } = await client.auth.signUp({ email, password: "correct-horse-battery", options: { data: { display_name: `${name} ${run}` } } });
  if (error) throw error;
  return { client, id: data.user.id, email };
}
const claim = async () => (await service.rpc("claim_daily_emails", { max_rows: 1000 })).data.filter((r) => Object.values(u).some((x) => x.id === r.user_id));
const yesterday = (who) => sql(`update notification_prefs set daily_email_last = current_date - 2 where user_id = '${who.id}'`);

before(async () => {
  for (const n of ["ana", "ben", "cal", "dee"]) u[n] = await signUp(n);
  for (const n of ["ana", "ben", "cal"]) sql(`update profiles set time_zone = '${awake}' where id = '${u[n].id}'`);
  if (asleep) sql(`update profiles set time_zone = '${asleep}' where id = '${u.dee.id}'`);
});

test("off by default; players can only change their own setting", async () => {
  assert.equal((await u.ana.client.rpc("my_notification_prefs")).data.daily_email, false);
  assert.deepEqual(await claim(), []);
  assert.ok((await u.ana.client.rpc("claim_daily_emails", { max_rows: 10 })).error, "players can't claim emails");
});

test("opting in after 8 a.m. waits until tomorrow, then sends once a day", async () => {
  assert.equal((await u.ana.client.rpc("set_daily_email", { enabled: true })).data, true);
  assert.deepEqual(await claim(), [], "not straight away on the day you opt in");
  yesterday(u.ana);
  const rows = await claim();
  assert.equal(rows.length, 1);
  assert.equal(rows[0].email, u.ana.email);
  assert.equal(rows[0].display_name, `ana ${run}`);
  assert.equal(typeof rows[0].current_streak, "number");
  assert.deepEqual(await claim(), [], "only once per day");
});

test("not sent if today's daily is already started, or before 8 a.m.", async () => {
  await u.ben.client.rpc("set_daily_email", { enabled: true });
  yesterday(u.ben);
  const { error } = await u.ben.client.rpc("start_daily");
  assert.equal(error, null);
  assert.deepEqual(await claim(), []);
  if (asleep) {
    await u.dee.client.rpc("set_daily_email", { enabled: true });
    yesterday(u.dee);
    assert.deepEqual(await claim(), [], `it's before 8 in ${asleep}`);
  }
});

test("the unsubscribe link works signed out", async () => {
  const token = (await u.ana.client.rpc("my_notification_prefs")).data.daily_email_token;
  const anon = createClient(status.API_URL, status.ANON_KEY, { auth: { persistSession: false } });
  assert.equal((await anon.rpc("unsubscribe_daily_email", { token })).data, true);
  assert.equal((await u.ana.client.rpc("my_notification_prefs")).data.daily_email, false);
  assert.equal((await anon.rpc("unsubscribe_daily_email", { token: "00000000-0000-0000-0000-000000000000" })).data, false);
});

test("the email worker sends it to the mailbox", async () => {
  await u.cal.client.rpc("set_daily_email", { enabled: true });
  yesterday(u.cal);
  await clearMail(u.cal.email);
  const ip = execSync("docker inspect -f '{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}' supabase_inbucket_crossword", { encoding: "utf8" }).trim();
  execSync("node scripts/email-worker.mjs --once", { env: { ...process.env, SMTP_URL: process.env.SMTP_URL ?? `smtp://${ip}:1025`, APP_URL: "https://crossword.test" }, stdio: "ignore" });
  let subjects = [];
  for (let i = 0; i < 25 && !subjects.length; i++) {
    subjects = await subjectsTo(u.cal.email);
    if (!subjects.length) await new Promise((r) => setTimeout(r, 200));
  }
  assert.deepEqual(subjects, ["Today's daily puzzle is ready"]);
  const { dailyEmail } = await import("../scripts/email-worker.mjs");
  const m = dailyEmail({ email: "x@example.com", display_name: "Sam Lee", current_streak: 4, token: "abc" });
  assert.match(m.subject, /4-day streak/);
  assert.match(m.text, /Hi Sam,/);
  assert.match(m.text, /unsubscribe\?t=abc/);
  assert.ok(m.headers["List-Unsubscribe"]);
});
