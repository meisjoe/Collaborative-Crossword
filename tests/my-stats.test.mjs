// Personal stats and daily streaks (days in the player's own time zone).
import { test, before } from "node:test";
import assert from "node:assert/strict";
import { createClient } from "@supabase/supabase-js";
import { execSync } from "node:child_process";

const status = JSON.parse(execSync("npx supabase status -o json", { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }));
const sql = (q) => execSync(`psql "${status.DB_URL}" -tA -v ON_ERROR_STOP=1`, { input: q, encoding: "utf8" }).trim();
const run = Date.now().toString(36);
const u = {};
let puzzle;

async function signUp(name) {
  const client = createClient(status.API_URL, status.ANON_KEY, { auth: { persistSession: false } });
  const { data, error } = await client.auth.signUp({ email: `stats-${name}-${run}@example.com`, password: "correct-horse-battery", options: { data: { display_name: `${name}-${run}` } } });
  if (error) throw error;
  return { client, id: data.user.id };
}
// A finished solo game, `daysAgo` days back in Auckland time, taking `mins` minutes.
const finished = (who, daysAgo, mins = 10) =>
  sql(`insert into games (puzzle_id, started_by, paid_with, started_at, completed_at)
       select '${puzzle}', '${u[who].id}', 'free', t - interval '${mins} minutes', t
       from (select ((date_trunc('day', now() at time zone 'Pacific/Auckland') - interval '${daysAgo} days' + interval '12 hours') at time zone 'Pacific/Auckland') t) x`);
const stats = async (who) => (await u[who].client.rpc("my_stats")).data;

before(async () => {
  for (const n of ["sol", "lapsed", "fresh"]) u[n] = await signUp(n);
  sql(`update profiles set time_zone = 'Pacific/Auckland' where id in ('${u.sol.id}', '${u.lapsed.id}', '${u.fresh.id}')`);
  puzzle = sql(`select id from puzzles where size = 15 and difficulty_score <= 3 limit 1`);
});

test("a streak counts consecutive days up to today", async () => {
  for (const d of [0, 1, 2]) finished("sol", d, 12);
  finished("sol", 0, 8); // two on the same day count once
  for (const d of [30, 31, 32, 33]) finished("sol", d);
  const s = await stats("sol");
  assert.equal(s.current_streak, 3);
  assert.equal(s.longest_streak, 4);
  assert.equal(s.played_today, true);
  assert.equal(s.solved, 8);
  assert.equal(s.solo, 8);
  assert.equal(s.days_played, 7);
  assert.equal(s.by_level.easy, 8);
  assert.equal(s.fastest_solo.easy, 8 * 60);
});

test("yesterday keeps the streak alive; a missed day ends it", async () => {
  finished("lapsed", 1);
  finished("lapsed", 2);
  let s = await stats("lapsed");
  assert.equal(s.current_streak, 2);
  assert.equal(s.played_today, false);
  sql(`update games set completed_at = completed_at - interval '1 day', started_at = started_at - interval '1 day' where started_by = '${u.lapsed.id}'`);
  s = await stats("lapsed");
  assert.equal(s.current_streak, 0, "last played two days ago");
  assert.equal(s.longest_streak, 2);
});

test("someone new has empty stats", async () => {
  const s = await stats("fresh");
  assert.equal(s.solved, 0);
  assert.equal(s.current_streak, 0);
  assert.deepEqual(s.by_level, {});
});
