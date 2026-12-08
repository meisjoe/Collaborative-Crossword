// Staff roles below admin: clue editors (clues only) and moderators (clues,
// plus free access, credits, bans and name changes on players).
import { test, before } from "node:test";
import assert from "node:assert/strict";
import { createClient } from "@supabase/supabase-js";
import { execSync } from "node:child_process";
import { enableTwoFactor } from "./totp.mjs";

const status = JSON.parse(execSync("npx supabase status -o json", { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }));
const service = createClient(status.API_URL, status.SERVICE_ROLE_KEY, { auth: { persistSession: false } });
const sql = (q) => execSync(`psql "${status.DB_URL}" -tA -v ON_ERROR_STOP=1`, { input: q, encoding: "utf8" }).trim();
const run = Date.now().toString(36);
const u = {};

async function signUp(name) {
  const client = createClient(status.API_URL, status.ANON_KEY, { auth: { persistSession: false } });
  const { data, error } = await client.auth.signUp({ email: `staff-${name}-${run}@example.com`, password: "correct-horse-battery", options: { data: { display_name: `${name}-${run}` } } });
  if (error) throw error;
  return { client, id: data.user.id };
}
const call = async (user, fn, args) => {
  const { data, error } = await user.client.rpc(fn, args);
  return { data, err: error?.message ?? null };
};
const denied = async (user, fn, args, re = /not_admin/) => assert.match((await call(user, fn, args)).err ?? "(allowed)", re, `${fn} should be refused`);
const allowed = async (user, fn, args) => {
  const { data, err } = await call(user, fn, args);
  assert.ok(!err || !/not_admin|not_allowed_for_your_role|admin_needs_two_factor/.test(err), `${fn} should be allowed, got ${err}`);
  return data;
};

let clue; // a real clue in a real puzzle, flagged and unflagged again

before(async () => {
  for (const n of ["boss", "ed", "mo", "mo2", "pat", "nofa"]) u[n] = await signUp(n);
  const { error } = await service.from("admins").insert([
    { user_id: u.boss.id, role: "admin" },
    { user_id: u.ed.id, role: "clue_editor" },
    { user_id: u.mo.id, role: "moderator" },
    { user_id: u.mo2.id, role: "moderator" },
    { user_id: u.nofa.id, role: "moderator" },
  ]);
  if (error) throw error;
  for (const n of ["boss", "ed", "mo", "mo2"]) await enableTwoFactor(u[n].client); // nofa: no two-factor
  const [p, dir, number] = sql(`select puzzle_id, dir, number from puzzle_words where clue is not null and not exists (select 1 from clue_flags f where f.answer = puzzle_words.answer and f.clue = puzzle_words.clue) limit 1`).split("|");
  clue = { p, the_dir: dir, the_number: Number(number) };
});

test("everyone can see their own role", async () => {
  assert.equal((await call(u.ed, "am_i_staff")).data, "clue_editor");
  assert.equal((await call(u.mo, "am_i_staff")).data, "moderator");
  assert.equal((await call(u.boss, "am_i_staff")).data, "admin");
  assert.equal((await call(u.pat, "am_i_staff")).data, null);
  assert.equal((await call(u.mo, "my_security_status")).data.staff_role, "moderator");
  // "Admin" still means a full admin.
  assert.equal((await call(u.mo, "am_i_admin")).data, false);
  assert.equal((await call(u.boss, "am_i_admin")).data, true);
});

test("clue editors: clues only", async () => {
  const { ed, pat } = u;
  assert.equal(await allowed(ed, "admin_flag_clue", { ...clue, on_: true }), true);
  assert.ok((await allowed(ed, "admin_flagged_clues", { p: clue.p })).some((r) => r.dir === clue.the_dir && r.number === clue.the_number));
  await allowed(ed, "admin_clue_review", {});
  await allowed(ed, "admin_clue_changes", {});
  // (A clue that doesn't exist: allowed to try, changes nothing.)
  await allowed(ed, "admin_rewrite_clue", { the_answer: "ZZZQ", the_clue: `none ${run}`, new_clue: "A made-up clue", difficulty: 2 });
  await allowed(ed, "admin_keep_clue", { the_answer: "ZZZQ", the_clue: `none ${run}`, difficulty: 2 });
  assert.equal(await allowed(ed, "admin_flag_clue", { ...clue, on_: false }), false);

  await denied(ed, "admin_users", {});
  await denied(ed, "admin_user_detail", { u: pat.id });
  await denied(ed, "admin_give_credits", { u: pat.id, n: 1 });
  await denied(ed, "admin_ban", { u: pat.id, reason: "x" });
  await denied(ed, "admin_overview", { tz: "UTC" });
  await denied(ed, "admin_excluded_words", {});
  await denied(pat, "admin_flag_clue", { ...clue, on_: true });
});

test("moderators: clues, plus free access, credits, bans and names on players", async () => {
  const { mo, pat } = u;
  await allowed(mo, "admin_flagged_clues", { p: clue.p });
  assert.ok((await allowed(mo, "admin_users", { search: `pat-${run}` })).some((r) => r.id === pat.id));
  const detail = await allowed(mo, "admin_user_detail", { u: pat.id });
  assert.equal(detail.staff_role, null);
  await allowed(mo, "admin_user_usage", { u: pat.id, period: "day", tz: "UTC" });

  const grant = await allowed(mo, "admin_give_access", { u: pat.id, days: 7, note: "Sorry" });
  assert.ok(grant.ends_at);
  await allowed(mo, "admin_end_access", { u: pat.id });
  assert.equal(await allowed(mo, "admin_give_credits", { u: pat.id, n: 3 }), 3);
  const renamed = await allowed(mo, "admin_rename_user", { u: pat.id, new_name: `Pat ${run}` });
  assert.equal(renamed.display_name, `Pat ${run}`);
  await allowed(mo, "admin_ban", { u: pat.id, reason: "testing" });
  await allowed(mo, "admin_unban", { u: pat.id });
  // It's all in the account's history, under the moderator's name.
  const history = (await call(u.boss, "admin_user_detail", { u: pat.id })).data.actions.map((a) => a.action);
  for (const a of ["give_access", "end_access", "give_credits", "rename", "ban", "unban"]) assert.ok(history.includes(a), `history has ${a}`);

  // Admin-only tools stay admin-only.
  await denied(mo, "admin_overview", { tz: "UTC" });
  await denied(mo, "admin_puzzle_stock", {});
  await denied(mo, "admin_tickets", { want_status: "all" });
  await denied(mo, "admin_excluded_words", {});
  await denied(mo, "admin_reset_two_factor", { u: pat.id });
  await denied(mo, "admin_set_staff_role", { u: pat.id, new_role: "clue_editor" });
});

test("moderators can't act on themselves or on staff at their level or above", async () => {
  const { mo, mo2, boss, ed } = u;
  const nope = /not_allowed_for_your_role/;
  await denied(mo, "admin_give_access", { u: mo.id, days: 30 }, nope);
  await denied(mo, "admin_give_credits", { u: mo.id, n: 5 }, nope);
  await denied(mo, "admin_ban", { u: mo2.id, reason: "x" }, nope);
  await denied(mo, "admin_rename_user", { u: mo2.id, new_name: "Nope" }, nope);
  await denied(mo, "admin_ban", { u: boss.id, reason: "x" }, nope);
  await denied(mo, "admin_give_credits", { u: boss.id, n: 1 }, nope);
  // A clue editor is below a moderator.
  assert.equal(await allowed(mo, "admin_give_credits", { u: ed.id, n: 1 }), 1);
});

test("staff tools need two-factor, like admin tools", async () => {
  await denied(u.nofa, "admin_users", {}, /admin_needs_two_factor/);
  await denied(u.nofa, "admin_flag_clue", { ...clue, on_: true }, /admin_needs_two_factor/);
});

test("admins make and unmake clue editors and moderators, never admins", async () => {
  const { boss, pat, mo } = u;
  await allowed(boss, "admin_set_staff_role", { u: pat.id, new_role: "clue_editor" });
  assert.equal((await call(pat, "am_i_staff")).data, "clue_editor");
  assert.equal((await call(boss, "admin_user_detail", { u: pat.id })).data.staff_role, "clue_editor");
  assert.equal((await call(boss, "admin_users", { search: `staff-pat-${run}` })).data[0].staff_role, "clue_editor");
  await allowed(boss, "admin_set_staff_role", { u: pat.id, new_role: "moderator" });
  assert.equal((await call(pat, "am_i_staff")).data, "moderator");
  await allowed(boss, "admin_set_staff_role", { u: pat.id, new_role: null });
  assert.equal((await call(pat, "am_i_staff")).data, null);
  const history = (await call(boss, "admin_user_detail", { u: pat.id })).data.actions.filter((a) => a.action === "staff_role");
  assert.equal(history.length, 3);

  await denied(boss, "admin_set_staff_role", { u: pat.id, new_role: "admin" }, /bad_role/);
  await denied(boss, "admin_set_staff_role", { u: boss.id, new_role: "moderator" }, /cannot_change_admin/);
  // Nobody makes themselves staff by writing to the list.
  const { error } = await mo.client.from("admins").update({ role: "admin" }).eq("user_id", mo.id);
  const { data: still } = await service.from("admins").select("role").eq("user_id", mo.id).single();
  assert.equal(still.role, "moderator", `role unchanged (${error?.message ?? "no rows visible"})`);
  // The helper checks can't be called directly.
  await denied(u.pat, "staff_rank", {}, /permission denied|Could not find/);
});
