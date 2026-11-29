// Two-factor authentication: an authenticator-app code after signing in,
// recovery codes, admins required to use it, and support resets.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createClient } from "@supabase/supabase-js";
import { execSync } from "node:child_process";
import { totp, enableTwoFactor } from "./totp.mjs";
import { latestCode, clearMail } from "./mail.mjs";

const status = JSON.parse(execSync("npx supabase status -o json", { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }));
const service = createClient(status.API_URL, status.SERVICE_ROLE_KEY, { auth: { persistSession: false } });
const run = Date.now().toString(36);
const PASSWORD = "correct-horse-battery";
const client = () => createClient(status.API_URL, status.ANON_KEY, { auth: { persistSession: false } });
const aal = async (c) => (await c.auth.mfa.getAuthenticatorAssuranceLevel()).data;

async function signUp(name) {
  const c = client();
  const email = `2fa-${name}-${run}@example.com`;
  const { data, error } = await c.auth.signUp({ email, password: PASSWORD, options: { data: { display_name: `${name} ${run}` } } });
  if (error) throw error;
  return { c, id: data.user.id, email };
}
async function signIn(email) {
  const c = client();
  const { error } = await c.auth.signInWithPassword({ email, password: PASSWORD });
  if (error) throw error;
  return c;
}
async function secondStep(c, secret) {
  const { data } = await c.auth.mfa.listFactors();
  const { error } = await c.auth.mfa.challengeAndVerify({ factorId: data.totp[0].id, code: totp(secret) });
  if (error) throw error;
}
async function rpc(c, fn, args) {
  const { data, error } = await c.rpc(fn, args);
  if (error) throw new Error(error.message);
  return data;
}

test("with two-factor on, a sign-in only works after an app code", async () => {
  const u = await signUp("on");
  assert.equal((await rpc(u.c, "my_security_status")).two_factor, false);
  const { secret } = await enableTwoFactor(u.c);
  assert.equal((await rpc(u.c, "my_security_status")).two_factor, true);

  const c = await signIn(u.email);
  assert.deepEqual(await aal(c), { ...(await aal(c)), currentLevel: "aal1", nextLevel: "aal2" });
  await assert.rejects(rpc(c, "my_allowance"), /two_factor_required/);
  const { error: readErr } = await c.from("profiles").select("id").limit(1);
  assert.match(readErr?.message ?? "", /two_factor_required/, "reads are blocked too");
  const bad = await c.auth.mfa.challengeAndVerify({ factorId: (await c.auth.mfa.listFactors()).data.totp[0].id, code: totp(secret, 5) });
  assert.ok(bad.error, "a wrong code is refused");
  await secondStep(c, secret);
  assert.equal(typeof (await rpc(c, "my_allowance")).credits, "number");
});

test("signing in with an emailed code instead of a password also needs the app code", async () => {
  const u = await signUp("emailcode");
  const { secret } = await enableTwoFactor(u.c);
  const c = client();
  await clearMail(u.email);
  const { error } = await c.auth.signInWithOtp({ email: u.email, options: { shouldCreateUser: false } });
  assert.equal(error, null);
  const { code } = await latestCode(u.email);
  await c.auth.verifyOtp({ email: u.email, token: code, type: "email" });
  await assert.rejects(rpc(c, "my_allowance"), /two_factor_required/);
  await secondStep(c, secret);
  await rpc(c, "my_allowance");
  // Unknown emails don't get an account made for them.
  const stranger = await client().auth.signInWithOtp({ email: `nobody-${run}@example.com`, options: { shouldCreateUser: false } });
  assert.ok(stranger.error);
});

test("account changes after an emailed code still need the app code", async () => {
  const u = await signUp("change");
  const { secret } = await enableTwoFactor(u.c);
  await clearMail(u.email);
  await u.c.auth.signInWithOtp({ email: u.email, options: { shouldCreateUser: false } });
  const { code } = await latestCode(u.email);
  await u.c.auth.verifyOtp({ email: u.email, token: code, type: "email" });
  await assert.rejects(rpc(u.c, "change_display_name", { new_name: "New Name" }), /two_factor_required/);
  await secondStep(u.c, secret);
  assert.equal((await rpc(u.c, "change_display_name", { new_name: "New Name" })).display_name, "New Name");
});

test("recovery codes: shown once, each works once, and turn two-factor off", async () => {
  const u = await signUp("recover");
  await assert.rejects(rpc(u.c, "new_recovery_codes"), /two_factor_required/, "only with two-factor on");
  const { secret } = await enableTwoFactor(u.c);
  const codes = await rpc(u.c, "new_recovery_codes");
  assert.equal(codes.length, 10);
  assert.match(codes[0], /^[A-Z2-9]{5}-[A-Z2-9]{5}$/);
  assert.equal(new Set(codes).size, 10);
  assert.equal((await rpc(u.c, "my_security_status")).recovery_codes_left, 10);

  // Lost phone: signed in with a password, then a recovery code.
  const c = await signIn(u.email);
  assert.equal(await rpc(c, "use_recovery_code", { code: "AAAAA-BBBBB" }), false);
  assert.equal(await rpc(c, "use_recovery_code", { code: codes[3].toLowerCase().replace("-", " ") }), true); // forgiving about case and spacing
  assert.equal((await rpc(c, "my_security_status")).two_factor, false, "two-factor is off, so they're in");
  const { data: left } = await service.from("mfa_recovery_codes").select("used_at").eq("user_id", u.id);
  assert.equal(left.length, 0, "old codes are cleared with it");
  // A used code can't be used again (after turning it back on).
  await enableTwoFactor(c);
  const c2 = await signIn(u.email);
  assert.equal(await rpc(c2, "use_recovery_code", { code: codes[3] }), false);
  assert.ok(secret);
});

test("recovery codes: 10 tries an hour", async () => {
  const u = await signUp("guess");
  await enableTwoFactor(u.c);
  await rpc(u.c, "new_recovery_codes");
  const c = await signIn(u.email);
  for (let i = 0; i < 10; i++) assert.equal(await rpc(c, "use_recovery_code", { code: `WRONG-${i}AAAA` }), false);
  await assert.rejects(rpc(c, "use_recovery_code", { code: "WRONG-ZZZZZ" }), /too_many_attempts/);
});

test("admins must use two-factor; support can reset someone's", async () => {
  const boss = await signUp("boss");
  const pat = await signUp("pat");
  await service.from("admins").insert({ user_id: boss.id });
  assert.equal(await rpc(boss.c, "am_i_admin"), true);
  await assert.rejects(rpc(boss.c, "admin_overview", {}), /admin_needs_two_factor/);
  // Support conversations are hidden from an admin without two-factor too.
  const ticket = await rpc(pat.c, "contact_support", { subject: "Hi", body: "Question" });
  const { data: hidden } = await boss.c.from("support_tickets").select("id").eq("id", ticket.id);
  assert.deepEqual(hidden, []);
  await assert.rejects(rpc(boss.c, "reply_support", { ticket: ticket.id, body: "Hello" }), /no_such_ticket/);
  const { secret } = await enableTwoFactor(boss.c);
  await rpc(boss.c, "admin_overview", {});
  const { data: shown } = await boss.c.from("support_tickets").select("id").eq("id", ticket.id);
  assert.equal(shown.length, 1);
  // A fresh admin sign-in can't do admin things before the app code.
  const c = await signIn(boss.email);
  await assert.rejects(rpc(c, "admin_overview", {}), /two_factor_required/);
  await secondStep(c, secret);

  await enableTwoFactor(pat.c);
  assert.equal((await rpc(c, "admin_user_detail", { u: pat.id })).two_factor, true);
  await rpc(c, "admin_reset_two_factor", { u: pat.id });
  assert.equal((await rpc(c, "admin_user_detail", { u: pat.id })).two_factor, false);
  await assert.rejects(rpc(c, "admin_reset_two_factor", { u: pat.id }), /no_two_factor/);
  await assert.rejects(rpc(pat.c, "admin_reset_two_factor", { u: boss.id }), /not_admin/);
});
