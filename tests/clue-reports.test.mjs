// Players report a clue from a puzzle they're playing; reported clues join the
// clue editors' review list until an editor rewrites or keeps them.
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
let game, word;

async function signUp(name) {
  const client = createClient(status.API_URL, status.ANON_KEY, { auth: { persistSession: false } });
  const { data, error } = await client.auth.signUp({ email: `report-${name}-${run}@example.com`, password: "correct-horse-battery", options: { data: { display_name: `${name}-${run}` } } });
  if (error) throw error;
  return { client, id: data.user.id };
}
const call = async (user, fn, args) => {
  const { data, error } = await user.client.rpc(fn, args);
  return { data, err: error?.message ?? null };
};

before(async () => {
  for (const n of ["ana", "ben", "out", "ed"]) u[n] = await signUp(n);
  await service.from("admins").insert({ user_id: u.ed.id, role: "clue_editor" });
  await enableTwoFactor(u.ed.client);
  const { data: prof } = await u.ana.client.from("profiles").select("friend_code").eq("id", u.ana.id).single();
  await u.ben.client.rpc("add_friend_by_code", { code: prof.friend_code });
  const { data: grp } = await u.ana.client.rpc("create_group", { group_name: "Reporters", member_ids: [u.ben.id] });
  const { data: g, error } = await u.ana.client.rpc("start_game", { g: grp.id, want_size: 15, want_difficulty: "easy" });
  if (error) throw error;
  game = g;
  const [dir, number, answer, clue] = sql(`select dir, number, answer, clue from puzzle_words where puzzle_id = '${g.puzzle_id}' and clue is not null order by dir, number limit 1`).split("|");
  word = { dir, number: Number(number), answer, clue };
});

const report = (who, reason, note) => call(u[who], "report_clue", { g: game.id, the_dir: word.dir, the_number: word.number, the_reason: reason, the_note: note });
const reviewRow = async () => (await call(u.ed, "admin_clue_review")).data.find((r) => r.answer === word.answer && r.clue === word.clue);

test("only players in the game can report its clues", async () => {
  assert.match((await report("out", "wrong")).err, /not_allowed/);
  assert.match((await report("ana", "rude-word")).err ?? "", /check|violates/);
  assert.match((await report("ana", "other", "see https://example.com")).err, /links_not_allowed/);
});

test("reports reach the clue editors with reasons and notes", async () => {
  assert.equal((await report("ana", "unclear")).data, true);
  assert.equal((await report("ben", "wrong", "Answer is plural, clue isn't")).data, true);
  // Reporting again changes your reason instead of counting twice.
  assert.equal((await report("ana", "typo")).data, true);
  const mine = (await call(u.ana, "my_clue_reports", { g: game.id })).data;
  assert.deepEqual(mine, [{ dir: word.dir, number: word.number }]);
  const r = await reviewRow();
  assert.ok(r, "reported clue is on the review list");
  assert.equal(r.reports, 2);
  assert.deepEqual([...r.report_reasons].sort(), ["typo", "wrong"]);
  assert.deepEqual(r.report_notes, ["Answer is plural, clue isn't"]);
  // Players can't read the reports or the review list.
  assert.match((await call(u.ana, "admin_clue_review")).err, /not_admin/);
  const { data } = await u.ana.client.from("clue_reports").select("*");
  assert.ok(!data || data.length === 0);
});

test("keeping the clue settles its reports", async () => {
  const { err } = await call(u.ed, "admin_keep_clue", { the_answer: word.answer, the_clue: word.clue, difficulty: 3 });
  assert.equal(err, null);
  assert.equal(await reviewRow(), undefined);
  assert.equal(sql(`select count(*) from clue_reports where answer = '${word.answer.replace(/'/g, "''")}' and clue = '${word.clue.replace(/'/g, "''")}'`), "0");
});
