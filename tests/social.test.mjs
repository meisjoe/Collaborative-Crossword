// Accounts from Apple / Google sign-in: their names, Apple's one-time name,
// and setting a first password (which needs an emailed code like any change).
import { test } from "node:test";
import assert from "node:assert/strict";
import { createClient } from "@supabase/supabase-js";
import { execSync } from "node:child_process";
import { latestCode, clearMail } from "./mail.mjs";

const status = JSON.parse(execSync("npx supabase status -o json", { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }));
const service = createClient(status.API_URL, status.SERVICE_ROLE_KEY, { auth: { persistSession: false } });
const DB = "postgresql://postgres:postgres@127.0.0.1:54322/postgres";
const sql = (q) => execSync(`psql "${DB}" -qtA -v ON_ERROR_STOP=1`, { input: q, encoding: "utf8" }).trim();
const run = Date.now().toString(36);
const client = () => createClient(status.API_URL, status.ANON_KEY, { auth: { persistSession: false } });

// Like an account the sign-in service makes for a Google sign-in: a Google
// login and no password. (Made with the admin tool, then its login switched to Google.)
async function socialAccount(email, meta = {}) {
  const { data, error } = await service.auth.admin.createUser({ email, email_confirm: true, user_metadata: meta });
  if (error) throw error;
  const id = data.user.id;
  sql(`begin; set local app.trusted_account_change = 'on';
       update auth.identities set provider = 'google', provider_id = 'g-${id}' where user_id = '${id}';
       update auth.users set encrypted_password = '' where id = '${id}'; commit;`);
  return id;
}
const nameOf = (id) => sql(`select display_name from profiles where id = '${id}'`);
async function signInByCode(email) {
  const c = client();
  await clearMail(email);
  const { error } = await c.auth.signInWithOtp({ email, options: { shouldCreateUser: false } });
  if (error) throw error;
  const { code } = await latestCode(email);
  const { error: e2 } = await c.auth.verifyOtp({ email, token: code, type: "email" });
  if (e2) throw e2;
  return c;
}

test("new accounts get a sensible name from the sign-in", async () => {
  assert.equal(nameOf(await socialAccount(`g1-${run}@example.com`, { full_name: "Ana García", name: "Ana" })), "Ana García");
  assert.equal(nameOf(await socialAccount(`g2-${run}@example.com`, { name: "Ben" })), "Ben");
  assert.equal(nameOf(await socialAccount(`plainname-${run}@example.com`)), `plainname-${run}`);
  assert.equal(nameOf(await socialAccount(`x7f2k${run}@privaterelay.appleid.com`)), "Player", "Apple's hidden address isn't a name");
  assert.equal(nameOf(await socialAccount(`g3-${run}@example.com`, { full_name: "Visit spam.example.com" })), "Player", "no links in names");
});

test("Apple's name can be set once, right after the account is made", async () => {
  const email = `apple-${run}@privaterelay.appleid.com`;
  const id = await socialAccount(email);
  const c = await signInByCode(email);
  const { data, error } = await c.rpc("set_first_name", { new_name: "Chris Lee" });
  assert.equal(error, null);
  assert.equal(data.display_name, "Chris Lee");
  const again = await c.rpc("set_first_name", { new_name: "Someone Else" });
  assert.match(again.error?.message ?? "", /use_change_display_name/, "only once");
  // An older account can't use it.
  const email2 = `older-${run}@example.com`;
  const id2 = await socialAccount(email2);
  sql(`update profiles set created_at = now() - interval '11 minutes' where id = '${id2}'`);
  const c2 = await signInByCode(email2);
  const late = await c2.rpc("set_first_name", { new_name: "Late Name" });
  assert.match(late.error?.message ?? "", /use_change_display_name/);
  assert.ok(id);
});

test("setting a first password needs an emailed code, like changing one", async () => {
  const email = `nopw-${run}@example.com`;
  const id = await socialAccount(email, { full_name: "No Password" });
  const c = await signInByCode(email);
  const before = (await c.rpc("my_sign_in_methods")).data;
  assert.equal(before.has_password, false);
  assert.ok(before.providers.includes("google"));
  // A session alone (here, one that confirmed a code a while ago... or a stolen one) can't add a password.
  const direct = await c.auth.updateUser({ password: "a-first-password" });
  assert.ok(direct.error, "refused without permission");
  // With the emailed code just confirmed: allowed.
  const { error } = await c.rpc("allow_account_change", { what: "password" });
  assert.equal(error, null);
  const { error: e2 } = await c.auth.updateUser({ password: "a-first-password" });
  assert.equal(e2, null);
  assert.equal((await c.rpc("my_sign_in_methods")).data.has_password, true);
  const { error: e3 } = await client().auth.signInWithPassword({ email, password: "a-first-password" });
  assert.equal(e3, null);
  assert.ok(id);
});
