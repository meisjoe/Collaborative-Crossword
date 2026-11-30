// Clue ratings follow play: help rates set difficulty (and so points), hard-to-
// solve clues go to admin review, and admins keep or rewrite them.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createClient } from "@supabase/supabase-js";
import { execSync } from "node:child_process";
import { enableTwoFactor } from "./totp.mjs";

const status = JSON.parse(execSync("npx supabase status -o json", { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }));
const service = createClient(status.API_URL, status.SERVICE_ROLE_KEY, { auth: { persistSession: false } });
const DB = "postgresql://postgres:postgres@127.0.0.1:54322/postgres";
const sql = (q) => execSync(`psql "${DB}" -qtA -v ON_ERROR_STOP=1`, { input: q, encoding: "utf8" }).trim();
const run = Date.now().toString(36);
let boss, puzzleId, playerId;

// A 3x3 with three across answers, each with its own clue (made unique per run).
const CLUES = { CAT: `Purring pet ${run}`, ARE: `Exist ${run}`, TEE: `Golf peg ${run}` };
const word = (ans) => JSON.parse(sql(`select row_to_json(w) from puzzle_words w where puzzle_id = '${puzzleId}' and answer = '${ans}'`));

before(async () => {
  const c = createClient(status.API_URL, status.ANON_KEY, { auth: { persistSession: false } });
  const { data } = await c.auth.signUp({ email: `clues-boss-${run}@example.com`, password: "correct-horse-battery" });
  boss = { c, id: data.user.id };
  await service.from("admins").insert({ user_id: boss.id });
  await enableTwoFactor(c);
  playerId = boss.id;
  const clues = {
    across: [
      { number: 1, clue: CLUES.CAT, cells: [[0, 0], [0, 1], [0, 2]] },
      { number: 4, clue: CLUES.ARE, cells: [[1, 0], [1, 1], [1, 2]] },
      { number: 5, clue: CLUES.TEE, cells: [[2, 0], [2, 1], [2, 2]] },
    ],
    down: [],
  };
  puzzleId = sql(`insert into puzzles (title, size, difficulty, grid, clues, published)
    values ('Clue test ${run}', 3, 'easy', '[[1,2,3],[4,0,0],[5,0,0]]', '${JSON.stringify(clues)}', false) returning id`);
  sql(`insert into puzzle_solutions (puzzle_id, solution) values ('${puzzleId}', 'CATARETEE')`);
  // Written as: CAT medium, ARE easy, TEE hard.
  sql(`insert into puzzle_words (puzzle_id, dir, number, cells, zipf, clue_difficulty) values
    ('${puzzleId}', 'across', 1, '{0,1,2}', 4.5, 2), ('${puzzleId}', 'across', 4, '{3,4,5}', 4.5, 1), ('${puzzleId}', 'across', 5, '{6,7,8}', 4.5, 3)`);
  // 25 finished games. Help: CAT 2 of 25 (8%), ARE 10 of 25 (40%), TEE 20 of 25 (80%).
  for (let i = 0; i < 25; i++) {
    const g = sql(`insert into games (puzzle_id, started_by, paid_with, completed_at) values ('${puzzleId}', '${playerId}', 'free', now()) returning id`);
    const help = [];
    if (i < 2) help.push(`('${g}', 'across', 1, 1, false, false)`);
    if (i < 10) help.push(`('${g}', 'across', 4, 0, true, false)`);
    if (i < 20) help.push(`('${g}', 'across', 5, 0, false, true)`);
    if (help.length) sql(`insert into game_word_help (game_id, dir, number, hints, checked, revealed) values ${help.join(",")}`);
  }
});

after(() => {
  sql(`delete from games where puzzle_id = '${puzzleId}'; delete from clue_locks where clue like '%${run}%'; delete from clue_flags where clue like '%${run}%'; delete from clue_adjustments where clue like '%${run}%' or new_clue like '%${run}%'`);
});

test("each word knows its answer and clue", () => {
  assert.equal(word("CAT").clue, CLUES.CAT);
  assert.equal(word("TEE").rated_difficulty, 3);
});

test("ratings follow how often players needed help", async () => {
  const { error } = await service.rpc("recalibrate_clues");
  assert.equal(error, null);
  assert.equal(word("CAT").clue_difficulty, 1, "8% needed help: easy");
  assert.equal(word("ARE").clue_difficulty, 3, "40% needed help: hard (worth more points)");
  assert.equal(word("TEE").clue_difficulty, 3);
  assert.equal(word("ARE").rated_difficulty, 1, "the original rating is kept for reference");
  // More points from now on: an easy clue is x1, a hard one x2.
  assert.equal(Number(sql(`select word_points(3, 4.5, false, 3::smallint)`)), 2 * Number(sql(`select word_points(3, 4.5, false, 1::smallint)`)));
  const changes = (await boss.c.rpc("admin_clue_changes", { lim: 500 })).data.filter((c) => c.clue.includes(run));
  assert.deepEqual(changes.map((c) => `${c.answer} ${c.from_difficulty}>${c.to_difficulty}`).sort(), ["ARE 1>3", "CAT 2>1"]);
  // Running again changes nothing.
  sql(`select recalibrate_clues()`);
  assert.equal((await boss.c.rpc("admin_clue_changes", { lim: 500 })).data.filter((c) => c.clue.includes(run)).length, 2);
});

test("clues most players need help with go to review; admins keep or rewrite them", async () => {
  const review = (await boss.c.rpc("admin_clue_review")).data.filter((r) => r.clue.includes(run));
  assert.deepEqual(review.map((r) => r.answer), ["TEE"]);
  assert.equal(Number(review[0].help_rate), 0.8);

  // Rewrite: the new wording is used everywhere, and a clue can't contain the answer.
  const bad = await boss.c.rpc("admin_rewrite_clue", { the_answer: "TEE", the_clue: CLUES.TEE, new_clue: "Tee time spot", difficulty: 2 });
  assert.match(bad.error?.message ?? "", /clue_contains_answer/);
  const { data: n, error } = await boss.c.rpc("admin_rewrite_clue", { the_answer: "TEE", the_clue: CLUES.TEE, new_clue: `Ball holder on the first hole ${run}`, difficulty: 2 });
  assert.equal(error, null);
  assert.equal(n, 1);
  assert.equal(word("TEE").clue, `Ball holder on the first hole ${run}`);
  assert.equal(word("TEE").clue_difficulty, 2);
  const shown = JSON.parse(sql(`select clues from puzzles where id = '${puzzleId}'`)).across.find((c) => c.number === 5);
  assert.equal(shown.clue, `Ball holder on the first hole ${run}`);

  // Keep: the rating stays put, even when the nightly job runs.
  await boss.c.rpc("admin_keep_clue", { the_answer: "CAT", the_clue: CLUES.CAT, difficulty: 2 });
  sql(`select recalibrate_clues()`);
  assert.equal(word("CAT").clue_difficulty, 2);

  // Players can't do any of this.
  const p = createClient(status.API_URL, status.ANON_KEY, { auth: { persistSession: false } });
  await p.auth.signUp({ email: `clues-player-${run}@example.com`, password: "correct-horse-battery" });
  assert.match((await p.rpc("admin_clue_review")).error?.message ?? "", /not_admin/);
  assert.match((await p.rpc("recalibrate_clues")).error?.message ?? "", /permission denied/);
});

test("admins flag a clue from a puzzle; it goes to review until rewritten or kept", async () => {
  const { data: on, error } = await boss.c.rpc("admin_flag_clue", { p: puzzleId, the_dir: "across", the_number: 4 });
  assert.equal(error, null);
  assert.equal(on, true);
  assert.deepEqual((await boss.c.rpc("admin_flagged_clues", { p: puzzleId })).data, [{ dir: "across", number: 4 }]);
  const review = (await boss.c.rpc("admin_clue_review")).data;
  assert.equal(review[0].answer, "ARE", "flagged clues come first");
  assert.equal(review[0].flagged, true);
  assert.equal(Number(review[0].plays), 25);

  // Unflag, and flag again.
  await boss.c.rpc("admin_flag_clue", { p: puzzleId, the_dir: "across", the_number: 4, on_: false });
  assert.deepEqual((await boss.c.rpc("admin_flagged_clues", { p: puzzleId })).data, []);
  await boss.c.rpc("admin_flag_clue", { p: puzzleId, the_dir: "across", the_number: 4 });

  // Keeping it settles the flag.
  await boss.c.rpc("admin_keep_clue", { the_answer: "ARE", the_clue: CLUES.ARE, difficulty: 3 });
  assert.deepEqual((await boss.c.rpc("admin_flagged_clues", { p: puzzleId })).data, []);
  assert.ok(!(await boss.c.rpc("admin_clue_review")).data.some((r) => r.clue === CLUES.ARE));

  // Players can't flag, and an unknown clue is an error.
  const p = createClient(status.API_URL, status.ANON_KEY, { auth: { persistSession: false } });
  await p.auth.signUp({ email: `clues-flagger-${run}@example.com`, password: "correct-horse-battery" });
  assert.match((await p.rpc("admin_flag_clue", { p: puzzleId, the_dir: "across", the_number: 4 })).error?.message ?? "", /not_admin/);
  assert.match((await boss.c.rpc("admin_flag_clue", { p: puzzleId, the_dir: "down", the_number: 9 })).error?.message ?? "", /not_found/);
});
