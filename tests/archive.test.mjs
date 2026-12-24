// Puzzle archive and favorites: finished puzzles listed with time and points,
// starring, and free solo replays that never earn points or count toward stats.
import { test, before } from "node:test";
import assert from "node:assert/strict";
import { createClient } from "@supabase/supabase-js";
import { execSync } from "node:child_process";

const status = JSON.parse(execSync("npx supabase status -o json", { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }));
const sql = (q) => execSync(`psql "${status.DB_URL}" -tA -v ON_ERROR_STOP=1`, { input: q, encoding: "utf8" }).trim();
const run = Date.now().toString(36);
const u = {};
let first, pz;

async function signUp(name) {
  const client = createClient(status.API_URL, status.ANON_KEY, { auth: { persistSession: false } });
  const { data, error } = await client.auth.signUp({ email: `arch-${name}-${run}@example.com`, password: "correct-horse-battery", options: { data: { display_name: `${name} ${run}` } } });
  if (error) throw error;
  return { client, id: data.user.id };
}
async function solve(who, game) {
  const sol = sql(`select solution from puzzle_solutions where puzzle_id = '${game.puzzle_id}'`);
  const rows = [...sol].map((ch, idx) => (ch === "#" ? null : { game_id: game.id, idx, letter: ch })).filter(Boolean);
  const { error } = await who.client.from("game_cells").insert(rows);
  assert.equal(error, null);
  assert.ok(sql(`select completed_at is not null from games where id = '${game.id}'`) === "t", "finished");
}

before(async () => {
  u.ana = await signUp("ana");
  u.ben = await signUp("ben");
  const { data, error } = await u.ana.client.rpc("start_game", { want_difficulty: "easy" });
  assert.equal(error, null);
  first = data;
  pz = first.puzzle_id;
});

test("a finished puzzle shows in the archive with time and points", async () => {
  assert.deepEqual((await u.ana.client.rpc("my_archive")).data, []);
  await solve(u.ana, first);
  const { data } = await u.ana.client.rpc("my_archive");
  assert.equal(data.length, 1);
  assert.equal(data[0].game_id, first.id);
  assert.equal(data[0].replay, false);
  assert.equal(data[0].favorite, false);
  assert.equal(data[0].level, "easy");
  assert.ok(data[0].points > 0, "earned points");
  assert.equal(typeof data[0].secs, "number");
  assert.deepEqual((await u.ben.client.rpc("my_archive")).data, [], "only your own");
});

test("star and unstar; only puzzles you've finished", async () => {
  assert.equal((await u.ana.client.rpc("is_favorite", { pz })).data, false);
  assert.equal((await u.ana.client.rpc("set_favorite", { pz, fav: true })).data, true);
  assert.equal((await u.ana.client.rpc("is_favorite", { pz })).data, true);
  const favs = (await u.ana.client.rpc("my_archive", { only_favorites: true })).data;
  assert.deepEqual(favs.map((r) => r.puzzle_id), [pz]);
  assert.equal((await u.ana.client.rpc("my_stats")).data.favorites, 1);
  assert.match((await u.ben.client.rpc("set_favorite", { pz, fav: true })).error?.message ?? "", /not_found/);
  await u.ana.client.rpc("set_favorite", { pz, fav: false });
  assert.deepEqual((await u.ana.client.rpc("my_archive", { only_favorites: true })).data, []);
  await u.ana.client.rpc("set_favorite", { pz, fav: true });
});

test("play again: free, solo, no points, not in stats or streaks", async () => {
  const statsBefore = (await u.ana.client.rpc("my_stats")).data;
  const freeBefore = (await u.ana.client.rpc("my_allowance")).data.free_used_today;
  assert.match((await u.ben.client.rpc("replay_puzzle", { pz })).error?.message ?? "", /not_found/, "only puzzles you finished");

  const { data: again, error } = await u.ana.client.rpc("replay_puzzle", { pz });
  assert.equal(error, null);
  assert.equal(again.paid_with, "replay");
  assert.equal(again.group_id, null);
  assert.equal(again.replay_of, first.id);
  assert.equal((await u.ana.client.rpc("replay_puzzle", { pz })).data.id, again.id, "carries on with the unfinished replay");
  assert.equal((await u.ana.client.rpc("my_allowance")).data.free_used_today, freeBefore, "doesn't use a free puzzle");

  await solve(u.ana, again);
  assert.equal(sql(`select count(*) from score_events where game_id = '${again.id}'`), "0", "no points");
  const statsAfter = (await u.ana.client.rpc("my_stats")).data;
  assert.equal(statsAfter.solved, statsBefore.solved);
  assert.equal(statsAfter.points, statsBefore.points);
  assert.equal(statsAfter.days_played, statsBefore.days_played);

  const rows = (await u.ana.client.rpc("my_archive")).data;
  assert.deepEqual(rows.map((r) => [r.game_id, r.replay, r.points]), [[again.id, true, 0], [first.id, false, rows[1].points]]);
  assert.ok(rows.every((r) => r.favorite), "the star follows the puzzle");
  assert.notEqual((await u.ana.client.rpc("replay_puzzle", { pz })).data.id, again.id, "a finished replay can be replayed again");
});

test("paging with `before`", async () => {
  const all = (await u.ana.client.rpc("my_archive")).data;
  const page1 = (await u.ana.client.rpc("my_archive", { max_rows: 1 })).data;
  const page2 = (await u.ana.client.rpc("my_archive", { max_rows: 1, before: page1[0].completed_at })).data;
  assert.deepEqual([...page1, ...page2].map((r) => r.game_id), all.slice(0, 2).map((r) => r.game_id));
});
