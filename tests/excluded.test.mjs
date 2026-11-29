// Admins' excluded words: add (optionally hiding puzzles that use the word),
// search, allow again. Players can't see or change the list.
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
// A made-up answer no real puzzle uses, e.g. "QJXKB".
const WORD = "QJX" + run.replace(/[^a-z]/g, "").toUpperCase().slice(0, 4).padEnd(2, "Q");
let boss, puzzleId;

before(async () => {
  const c = createClient(status.API_URL, status.ANON_KEY, { auth: { persistSession: false } });
  const { data } = await c.auth.signUp({ email: `words-boss-${run}@example.com`, password: "correct-horse-battery" });
  boss = { c, id: data.user.id };
  await service.from("admins").insert({ user_id: boss.id });
  await enableTwoFactor(c);
  const n = WORD.length;
  puzzleId = sql(`insert into puzzles (title, size, difficulty, grid, clues, published)
    values ('Words test ${run}', 11, 'easy', '[[1]]', '{"across":[{"number":1,"clue":"Test clue"}],"down":[]}', true) returning id`);
  sql(`insert into puzzle_solutions (puzzle_id, solution) values ('${puzzleId}', '${WORD}')`);
  sql(`insert into puzzle_words (puzzle_id, dir, number, cells) values ('${puzzleId}', 'across', 1, '{${[...Array(n).keys()].join(",")}}')`);
});

after(() => {
  sql(`delete from excluded_words where word = '${WORD}'; update puzzles set published = false where id = '${puzzleId}'`);
});

test("the starting list is there", async () => {
  const { data, error } = await boss.c.rpc("admin_excluded_words", { search: "smu" });
  assert.equal(error, null);
  assert.deepEqual(data.map((r) => r.word), ["SMUT"]);
});

test("excluding a word can hide the puzzles that use it; allowing it again works", async () => {
  assert.equal(Number((await boss.c.rpc("admin_word_usage", { the_word: WORD.toLowerCase() })).data), 1);
  const { data: hidden, error } = await boss.c.rpc("admin_exclude_word", { the_word: ` ${WORD.toLowerCase()} `, reason: "Test reason", hide_puzzles: true });
  assert.equal(error, null);
  assert.equal(Number(hidden), 1);
  assert.equal(sql(`select published from puzzles where id = '${puzzleId}'`), "f");
  const row = (await boss.c.rpc("admin_excluded_words", { search: WORD })).data[0];
  assert.equal(row.word, WORD);
  assert.equal(row.reason, "Test reason");
  assert.ok(row.added_by_name);
  assert.equal(Number(row.live_puzzles), 0);
  // The worker reads the list with the service key.
  const { data: list } = await service.from("excluded_words").select("word").eq("word", WORD);
  assert.equal(list.length, 1);

  await boss.c.rpc("admin_unexclude_word", { the_word: WORD });
  assert.deepEqual((await boss.c.rpc("admin_excluded_words", { search: WORD })).data, []);
  assert.match((await boss.c.rpc("admin_unexclude_word", { the_word: WORD })).error?.message ?? "", /not_excluded/);
  assert.match((await boss.c.rpc("admin_exclude_word", { the_word: "x" })).error?.message ?? "", /bad_word/);
});

test("players can't see or change the list", async () => {
  const p = createClient(status.API_URL, status.ANON_KEY, { auth: { persistSession: false } });
  await p.auth.signUp({ email: `words-player-${run}@example.com`, password: "correct-horse-battery" });
  assert.match((await p.rpc("admin_exclude_word", { the_word: "HELLO" })).error?.message ?? "", /not_admin/);
  assert.match((await p.rpc("admin_excluded_words", {})).error?.message ?? "", /not_admin/);
  assert.deepEqual((await p.from("excluded_words").select("word")).data, []);
});
