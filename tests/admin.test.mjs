// Admin accounts: free access, bans, usage stats and the support inbox.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createClient } from "@supabase/supabase-js";
import { execSync } from "node:child_process";
import { enableTwoFactor } from "./totp.mjs";

const status = JSON.parse(execSync("npx supabase status -o json", { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }));
const admin = createClient(status.API_URL, status.SERVICE_ROLE_KEY, { auth: { persistSession: false } });
const run = Date.now().toString(36);
const PASSWORD = "correct-horse-battery";
const u = {};
const TZ = "America/Chicago";
// These tests start their own puzzles, in a size the app never offers, so they
// don't depend on (or use up) the real library.
const TEST_SIZE = 11;

const emailOf = (name) => `adm-${name}-${run}@example.com`;
async function signUp(name) {
  const client = createClient(status.API_URL, status.ANON_KEY, { auth: { persistSession: false } });
  const { data, error } = await client.auth.signUp({ email: emailOf(name), password: PASSWORD, options: { data: { display_name: `${name}-${run}` } } });
  if (error) throw error;
  return { client, id: data.user.id };
}
async function rpc(user, fn, args) {
  const { data, error } = await user.client.rpc(fn, args);
  if (error) throw new Error(error.message);
  return data;
}
const fails = (p, re) => assert.rejects(p, re);

before(async () => {
  for (const n of ["boss", "pat", "mal", "nina"]) u[n] = await signUp(n);
  const { error } = await admin.from("admins").insert({ user_id: u.boss.id });
  if (error) throw error;
  // Admin tools need two-factor (tested in two-factor.test.mjs).
  await enableTwoFactor(u.boss.client);
  const grid = Array.from({ length: TEST_SIZE }, (_, r) => Array.from({ length: TEST_SIZE }, (_, c) => (r === 0 && c === 0 ? 1 : 0)));
  for (let i = 0; i < 12; i++) {
    const { data: pz, error: e } = await admin
      .from("puzzles")
      .insert({ title: `Admin test ${run} ${i}`, size: TEST_SIZE, difficulty: "easy", grid, clues: { across: [], down: [] } })
      .select("id")
      .single();
    if (e) throw e;
    await admin.from("puzzle_solutions").insert({ puzzle_id: pz.id, solution: "A".repeat(TEST_SIZE * TEST_SIZE) });
  }
});

after(async () => {
  await admin.from("puzzles").update({ published: false }).like("title", `Admin test ${run}%`);
});

test("only admins can use admin tools", async () => {
  assert.equal(await rpc(u.boss, "am_i_admin"), true);
  assert.equal(await rpc(u.pat, "am_i_admin"), false);
  await fails(rpc(u.pat, "admin_overview", { tz: TZ }), /not_admin/);
  await fails(rpc(u.pat, "admin_users", {}), /not_admin/);
  await fails(rpc(u.pat, "admin_give_access", { u: u.pat.id, days: 30 }), /not_admin/);
  await fails(rpc(u.pat, "admin_ban", { u: u.mal.id, reason: "x" }), /not_admin/);
  const { data } = await u.pat.client.from("admins").select("*");
  assert.deepEqual(data, [], "the admin list isn't readable");
  const { error } = await u.pat.client.from("admins").insert({ user_id: u.pat.id });
  assert.ok(error, "can't make yourself an admin");
});

test("free access for some days, extended, ended, and with no end", async () => {
  const { pat, boss } = u;
  for (let i = 0; i < 3; i++) await rpc(pat, "start_game", { want_size: TEST_SIZE });
  await fails(rpc(pat, "start_game", { want_size: TEST_SIZE }), /daily_limit_reached/);

  const g1 = await rpc(boss, "admin_give_access", { u: pat.id, days: 7, note: "Sorry about the bug" });
  const g2 = await rpc(boss, "admin_give_access", { u: pat.id, days: 3 });
  assert.equal(new Date(g2.starts_at).getTime(), new Date(g1.ends_at).getTime(), "extra days go after the current ones");
  const days = (new Date(g2.ends_at) - Date.now()) / 86400e3;
  assert.ok(days > 9.9 && days < 10.1, `about 10 days in total, got ${days}`);
  const allowance = await rpc(pat, "my_allowance");
  assert.equal(new Date(allowance.gift_until).getTime(), new Date(g2.ends_at).getTime());
  const gm = await rpc(pat, "start_game", { want_size: TEST_SIZE });
  assert.equal(gm.paid_with, "gift");

  await rpc(boss, "admin_end_access", { u: pat.id });
  assert.equal((await rpc(pat, "my_allowance")).gift_until, null);
  await fails(rpc(pat, "start_game", { want_size: TEST_SIZE }), /daily_limit_reached/);

  await rpc(boss, "admin_give_access", { u: pat.id, days: null });
  assert.equal((await rpc(pat, "my_allowance")).gift_until, "forever");
  await fails(rpc(boss, "admin_give_access", { u: pat.id, days: 5 }), /already_unlimited/);
  assert.equal((await rpc(pat, "start_game", { want_size: TEST_SIZE })).paid_with, "gift");

  assert.equal(await rpc(boss, "admin_give_credits", { u: pat.id, n: 5 }), 5);
  const detail = await rpc(boss, "admin_user_detail", { u: pat.id });
  assert.equal(detail.email, emailOf("pat"));
  assert.equal(detail.gift_until, "forever");
  assert.equal(detail.credits, 5);
  assert.deepEqual(detail.actions.map((a) => a.action), ["give_credits", "give_access", "end_access", "give_access", "give_access"]);
});

test("usage per day, week, month and year, and the busiest accounts", async () => {
  const { pat, boss } = u;
  const day = await rpc(boss, "admin_user_usage", { u: pat.id, period: "day", tz: TZ });
  assert.equal(day.length, 14);
  assert.equal(day[0].started, 5, "today: 3 free + 2 free-access starts");
  assert.equal(day[0].free, 3);
  assert.equal(day[0].paid, 2);
  assert.equal(day.slice(1).reduce((s, d) => s + d.started, 0), 0);
  for (const [period, n] of [["week", 12], ["month", 12], ["year", 5]]) {
    const rows = await rpc(boss, "admin_user_usage", { u: pat.id, period, tz: TZ });
    assert.equal(rows.length, n);
    assert.equal(rows[0].started, 5);
  }
  // Joining someone else's puzzle counts as joined, not started.
  const g = await rpc(pat, "create_group", { group_name: `Pat ${run}`, member_ids: [] });
  await rpc(u.nina, "join_group", { code: await rpc(pat, "create_group_invite", { g: g.id }) });
  const gm = await rpc(pat, "start_game", { g: g.id, want_size: TEST_SIZE });
  const { data: pz } = await u.nina.client.from("puzzles").select("grid").eq("id", gm.puzzle_id).single();
  const white = pz.grid.flat().findIndex((c) => c !== "#");
  const { error } = await u.nina.client.from("game_cells").insert({ game_id: gm.id, idx: white, letter: "A" });
  if (error) throw error;
  const nina = await rpc(boss, "admin_user_usage", { u: u.nina.id, period: "week", tz: TZ });
  assert.equal(nina[0].started, 0);
  assert.equal(nina[0].joined, 1);

  const list = await rpc(boss, "admin_users", { search: `adm-pat-${run}`, period: "day", tz: TZ });
  assert.equal(list.length, 1);
  assert.equal(list[0].started, 6);
  assert.equal(list[0].plan, "free access");
  const overview = await rpc(boss, "admin_overview", { tz: TZ });
  assert.ok(overview.periods.day.puzzles_started >= 6);
  assert.ok(overview.accounts >= 4);
});

test("a ban signs them out, blocks everything, hands on their groups; unban restores", async () => {
  const { boss, mal, nina } = u;
  const g = await rpc(mal, "create_group", { group_name: `Mal ${run}`, member_ids: [] });
  await rpc(nina, "join_group", { code: await rpc(mal, "create_group_invite", { g: g.id }) });
  await fails(rpc(boss, "admin_ban", { u: mal.id, reason: "  " }), /reason_required/);
  await fails(rpc(boss, "admin_ban", { u: boss.id, reason: "x" }), /cannot_ban_self/);
  await rpc(boss, "admin_ban", { u: mal.id, reason: "Spam" });

  // Their current sign-in stops working straight away, for reads and writes.
  await fails(rpc(mal, "my_allowance"), /account_suspended/);
  const { error: readErr } = await mal.client.from("profiles").select("id").limit(1);
  assert.match(readErr?.message ?? "", /account_suspended/);
  // They can't sign in again.
  const fresh = createClient(status.API_URL, status.ANON_KEY, { auth: { persistSession: false } });
  const { error: signInErr } = await fresh.auth.signInWithPassword({ email: emailOf("mal"), password: PASSWORD });
  assert.match(signInErr?.message ?? "", /banned/i);
  // Their group passed to Nina.
  const { data: grp } = await nina.client.from("groups").select("owner_id").eq("id", g.id).single();
  assert.equal(grp.owner_id, nina.id);
  const detail = await rpc(boss, "admin_user_detail", { u: mal.id });
  assert.equal(detail.ban_reason, "Spam");
  assert.equal(detail.groups, 0);

  await rpc(boss, "admin_unban", { u: mal.id });
  const again = createClient(status.API_URL, status.ANON_KEY, { auth: { persistSession: false } });
  const { error: e2 } = await again.auth.signInWithPassword({ email: emailOf("mal"), password: PASSWORD });
  assert.equal(e2, null);
  assert.equal(typeof (await rpc({ client: again }, "my_allowance")).credits, "number");
});

test("support: players write in, admins reply as Support, links only from staff", async () => {
  const { pat, boss, nina } = u;
  await fails(rpc(pat, "contact_support", { subject: "Help", body: "see bad.example.com" }), /links_not_allowed/);
  const t = await rpc(pat, "contact_support", { subject: "Lost my streak", body: "My puzzle vanished 😢" });
  const inbox = await rpc(boss, "admin_tickets", { want_status: "open" });
  const row = inbox.find((x) => x.id === t.id);
  assert.equal(row.email, emailOf("pat"));
  assert.equal(row.last_body, "My puzzle vanished 😢");
  await rpc(boss, "reply_support", { ticket: t.id, body: "Fixed! Details at help.example.com" });
  await rpc(boss, "set_ticket_status", { ticket: t.id, new_status: "closed" });

  const { data: msgs } = await pat.client.from("support_messages").select("body, from_staff").eq("ticket_id", t.id).order("created_at");
  assert.deepEqual(msgs.map((m) => m.from_staff), [false, true]);
  const { data: nope } = await nina.client.from("support_tickets").select("id").eq("id", t.id);
  assert.deepEqual(nope, [], "other players can't see it");
  await fails(rpc(nina, "reply_support", { ticket: t.id, body: "hi" }), /no_such_ticket/);
  // The player replying reopens it.
  await rpc(pat, "reply_support", { ticket: t.id, body: "Thanks!" });
  const { data: tk } = await pat.client.from("support_tickets").select("status").eq("id", t.id).single();
  assert.equal(tk.status, "open");
});
