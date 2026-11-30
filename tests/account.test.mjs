// Account changes: password reset, and changing password, email or display
// name. Each needs a code emailed to the account's current address.
// (The "your password/email was changed" heads-up emails need a newer sign-in
// service than the local one, so they aren't checked here.)
import { test } from "node:test";
import assert from "node:assert/strict";
import { createClient } from "@supabase/supabase-js";
import { execSync } from "node:child_process";
import { latestCode, clearMail } from "./mail.mjs";
import { enableTwoFactor } from "./totp.mjs";

const status = JSON.parse(execSync("npx supabase status -o json", { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }));
const DB = "postgresql://postgres:postgres@127.0.0.1:54322/postgres";
const sql = (q) => execSync(`psql "${DB}" -qtA -v ON_ERROR_STOP=1`, { input: q, encoding: "utf8" }).trim();
const run = Date.now().toString(36);
const client = () => createClient(status.API_URL, status.ANON_KEY, { auth: { persistSession: false } });

async function signUp(name) {
  const c = client();
  const email = `acct-${name}-${run}@example.com`;
  const { data, error } = await c.auth.signUp({ email, password: "correct-horse-battery", options: { data: { display_name: `${name} ${run}` } } });
  if (error) throw error;
  return { c, id: data.user.id, email };
}
/** Email a code to the current address and confirm it, like the app's "Confirm it's you" step. */
async function confirmByEmail(u) {
  await clearMail(u.email);
  const { error } = await u.c.auth.signInWithOtp({ email: u.email, options: { shouldCreateUser: false } });
  if (error) throw error;
  const { code, subject } = await latestCode(u.email);
  assert.equal(subject, "Your crossword confirmation code");
  const { error: e2 } = await u.c.auth.verifyOtp({ email: u.email, token: code, type: "email" });
  if (e2) throw e2;
}
async function rpc(u, fn, args) {
  const { data, error } = await u.c.rpc(fn, args);
  if (error) throw new Error(error.message);
  return data;
}

test("forgot password: a code by email, then a new password", async () => {
  const u = await signUp("forgot");
  const c = client(); // signed out, on another device
  await c.auth.resetPasswordForEmail(u.email);
  const { code, subject } = await latestCode(u.email);
  assert.equal(subject, "Reset your crossword password");
  const wrong = await c.auth.verifyOtp({ email: u.email, token: code === "000000" ? "111111" : "000000", type: "recovery" });
  assert.ok(wrong.error, "a wrong code is refused");
  const { error } = await c.auth.verifyOtp({ email: u.email, token: code, type: "recovery" });
  assert.equal(error, null);
  await rpc({ c }, "allow_account_change", { what: "password" });
  const { error: e2 } = await c.auth.updateUser({ password: "a-brand-new-password" });
  assert.equal(e2, null);
  const { error: e3 } = await client().auth.signInWithPassword({ email: u.email, password: "a-brand-new-password" });
  assert.equal(e3, null);
});

test("changing a password needs a code from the account's email", async () => {
  const u = await signUp("pw");
  // Signed in, but no code: refused, even straight to the sign-in service.
  await assert.rejects(rpc(u, "allow_account_change", { what: "password" }), /confirm_email_first/);
  const direct = await u.c.auth.updateUser({ password: "sneaky-new-password" });
  assert.ok(direct.error, "no change without a code");
  await confirmByEmail(u);
  await rpc(u, "allow_account_change", { what: "password" });
  const { error } = await u.c.auth.updateUser({ password: "my-new-password-1" });
  assert.equal(error, null);
  // The permission is used up.
  const again = await u.c.auth.updateUser({ password: "my-new-password-2" });
  assert.ok(again.error, "one change per confirmation");
  const { error: e2 } = await client().auth.signInWithPassword({ email: u.email, password: "my-new-password-1" });
  assert.equal(e2, null);
});

test("changing email: a code to the current address, then one to the new address", async () => {
  const u = await signUp("mail");
  const newEmail = `acct-mail-new-${run}@example.com`;
  const direct = await u.c.auth.updateUser({ email: newEmail });
  assert.ok(direct.error, "no change without confirming the current address");
  await confirmByEmail(u);
  await rpc(u, "allow_account_change", { what: "email" });
  const { error } = await u.c.auth.updateUser({ email: newEmail });
  assert.equal(error, null);
  const { code, subject } = await latestCode(newEmail);
  assert.equal(subject, "Confirm your new email");
  // Still the old address until the new one is confirmed.
  assert.equal(sql(`select email from auth.users where id = '${u.id}'`), u.email);
  const { error: e2 } = await u.c.auth.verifyOtp({ email: newEmail, token: code, type: "email_change" });
  assert.equal(e2, null);
  assert.equal(sql(`select email from auth.users where id = '${u.id}'`), newEmail);
  const { error: e3 } = await client().auth.signInWithPassword({ email: newEmail, password: "correct-horse-battery" });
  assert.equal(e3, null, "sign in with the new email");
  const { error: e4 } = await client().auth.signInWithPassword({ email: u.email, password: "correct-horse-battery" });
  assert.ok(e4, "the old email no longer signs in");
});

test("display names: not unique, no emailed code needed, no waiting period (unless one is set)", async () => {
  const a = await signUp("namea");
  const b = await signUp("nameb");
  const direct = await a.c.from("profiles").update({ display_name: "Sneaky" }).eq("id", a.id);
  assert.match(direct.error?.message ?? "", /use_change_display_name/);
  await assert.rejects(rpc(a, "change_display_name", { new_name: "Jordan (jordan.com)" }), /links_not_allowed_in_name/);
  await assert.rejects(rpc(a, "change_display_name", { new_name: "   " }), /bad_name_length/);
  const p = await rpc(a, "change_display_name", { new_name: "  Jordan  " });
  assert.equal(p.display_name, "Jordan");
  // Another person can use the same name.
  assert.equal((await rpc(b, "change_display_name", { new_name: "Jordan" })).display_name, "Jordan");
  // No waiting period by default: change again straight away.
  assert.equal((await rpc(a, "my_name_change_info")).next_change_at, null);
  assert.equal((await rpc(a, "change_display_name", { new_name: "Jordan B" })).display_name, "Jordan B");
  // The setting can bring one back.
  sql(`update app_config set value = '30' where key = 'name_change_days'`);
  try {
    await assert.rejects(rpc(a, "change_display_name", { new_name: "Jordan C" }), /name_change_too_soon/);
    const days = (new Date((await rpc(a, "my_name_change_info")).next_change_at) - Date.now()) / 86400e3;
    assert.ok(days > 29.9 && days <= 30, `next change in 30 days, got ${days}`);
  } finally {
    sql(`update app_config set value = '0' where key = 'name_change_days'`);
  }
});

test("a code is only good for 10 minutes of changes", async () => {
  const u = await signUp("old");
  await confirmByEmail(u);
  // Pretend the code was confirmed 11 minutes ago: the token's sign-in time is checked.
  const { data } = await u.c.auth.getSession();
  const claims = JSON.parse(Buffer.from(data.session.access_token.split(".")[1], "base64url"));
  const otp = claims.amr.find((x) => x.method === "otp");
  assert.ok(otp && Math.abs(otp.timestamp - Date.now() / 1000) < 60, "fresh code confirmation is in the token");
  const stale = sql(`select set_config('request.jwt.claims', '${JSON.stringify({ ...claims, amr: [{ method: "otp", timestamp: otp.timestamp - 660 }] })}', false); select identity_confirmed()`);
  assert.match(stale, /f$/);
});

test("admins can change someone's name; it's in the admin history and doesn't use up theirs", async () => {
  const boss = await signUp("renameboss");
  const who = await signUp("renamee");
  sql(`insert into admins (user_id) values ('${boss.id}')`);
  await enableTwoFactor(boss.c);
  await assert.rejects(rpc(who, "admin_rename_user", { u: boss.id, new_name: "Nope" }), /not_admin/);
  await assert.rejects(rpc(boss, "admin_rename_user", { u: who.id, new_name: "See site.com" }), /links_not_allowed_in_name/);
  const p = await rpc(boss, "admin_rename_user", { u: who.id, new_name: "  Friendly Name " });
  assert.equal(p.display_name, "Friendly Name");
  assert.equal(p.name_changed_at, null, "their own name change isn't used up");
  const detail = await rpc(boss, "admin_user_detail", { u: who.id });
  assert.deepEqual(detail.actions[0].details.to, "Friendly Name");
  assert.equal(detail.actions[0].action, "rename");
});
