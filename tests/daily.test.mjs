// The daily puzzle: the same puzzle for everyone on a date, free, solo; a
// leaderboard by time (reveals rank last); kept out of regular play.
import { test, before } from "node:test";
import assert from "node:assert/strict";
import { createClient } from "@supabase/supabase-js";
import { execSync } from "node:child_process";

const status = JSON.parse(execSync("npx supabase status -o json", { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }));
const sql = (q) => execSync(`psql "${status.DB_URL}" -tA -v ON_ERROR_STOP=1`, { input: q, encoding: "utf8" }).trim();
const run = Date.now().toString(36);
const u = {};

async function signUp(name) {
  const client = createClient(status.API_URL, status.ANON_KEY, { auth: { persistSession: false } });
  const { data, error } = await client.auth.signUp({ email: `daily-${name}-${run}@example.com`, password: "correct-horse-battery", options: { data: { display_name: `${name}-${run}` } } });
  if (error) throw error;
  return { client, id: data.user.id };
}
const rpc = async (who, fn, args) => {
  const { data, error } = await u[who].client.rpc(fn, args);
  if (error) throw new Error(`${fn}: ${error.message}`);
  return data;
};
// Finish a game in `secs` seconds, optionally with a revealed square.
const finish = (gameId, secs, revealed = false) => {
  // Reveal the first white square (square 0 may be black).
  if (revealed) sql(`insert into game_cells (game_id, idx, letter, revealed)
    select '${gameId}', strpos(s.solution, regexp_replace(s.solution, '^#*(.).*$', '\\1')) - 1, 'A', true
    from games g join puzzle_solutions s on s.puzzle_id = g.puzzle_id where g.id = '${gameId}'
    on conflict (game_id, idx) do update set revealed = true`);
  sql(`update games set started_at = now() - interval '${secs} seconds', completed_at = now() where id = '${gameId}'`);
};

before(async () => {
  for (const n of ["ann", "bo", "cy", "di"]) u[n] = await signUp(n);
  sql(`update profiles set time_zone = 'UTC' where display_name like '%-${run}'`);
  const { data: prof } = await u.ann.client.from("profiles").select("friend_code").eq("id", u.ann.id).single();
  await u.bo.client.rpc("add_friend_by_code", { code: prof.friend_code });
});

test("everyone gets the same puzzle, free and solo, once a day", async () => {
  const a = await rpc("ann", "my_daily"), b = await rpc("bo", "my_daily");
  assert.equal(a.puzzle_id, b.puzzle_id);
  assert.equal(a.game_id, null);
  const before = (await rpc("ann", "my_allowance")).free_used_today;
  const g1 = await rpc("ann", "start_daily");
  const g2 = await rpc("ann", "start_daily");
  assert.equal(g1.id, g2.id, "carrying on, not a second game");
  assert.equal(g1.paid_with, "daily");
  assert.equal(g1.group_id, null);
  assert.equal(g1.puzzle_id, a.puzzle_id);
  assert.equal((await rpc("ann", "my_allowance")).free_used_today, before, "doesn't use a free puzzle");
});

test("daily puzzles are kept out of regular play", async () => {
  const { puzzle_id } = await rpc("cy", "my_daily");
  const { error } = await u.cy.client.rpc("start_game", { want_puzzle: puzzle_id });
  assert.match(error.message, /no_puzzle_available/);
  const { data: choices, error: e2 } = await u.cy.client.rpc("puzzle_choices", { want_size: 15 });
  assert.equal(e2, null);
  assert.ok(choices.length > 0);
  assert.ok(!choices.some((c) => c.puzzle_id === puzzle_id), "not offered in the picker");
});

test("the leaderboard ranks by time; reveals after clean solves; friends filter", async () => {
  const games = {};
  for (const n of ["ann", "bo", "cy", "di"]) games[n] = (await rpc(n, "start_daily")).id;
  finish(games.ann, 300);
  finish(games.bo, 200, true); // fastest, but revealed a square
  finish(games.cy, 400);
  // di hasn't finished.
  const board = (await rpc("ann", "daily_leaderboard", {})).filter((r) => r.display_name.endsWith(run));
  assert.deepEqual(board.map((r) => [r.display_name.split("-")[0], r.secs, r.revealed]), [["ann", 300, false], ["cy", 400, false], ["bo", 200, true]]);
  assert.ok(board.find((r) => r.display_name.startsWith("ann")).is_me);
  const friends = await rpc("ann", "daily_leaderboard", { friends_only: true });
  assert.deepEqual(friends.map((r) => r.display_name.split("-")[0]).sort(), ["ann", "bo"]);
  const mine = await rpc("ann", "my_daily");
  assert.equal(mine.secs, 300);
  assert.ok(mine.rank >= 1 && mine.finished >= 3);
});
