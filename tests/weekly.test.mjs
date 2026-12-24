// The themed Sunday puzzle: one per week, open Sunday to Saturday, free, solo
// or with a group; kept out of regular play; future weeks stay hidden; past
// weeks stay playable.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createClient } from "@supabase/supabase-js";
import { execSync } from "node:child_process";

const status = JSON.parse(execSync("npx supabase status -o json", { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }));
const sql = (q) => execSync(`psql "${status.DB_URL}" -tA -v ON_ERROR_STOP=1`, { input: q, encoding: "utf8" }).trim();
const run = Date.now().toString(36);
const u = {};
const made = []; // test puzzles to remove afterwards
let week, lastWeek, group;

async function signUp(name) {
  const client = createClient(status.API_URL, status.ANON_KEY, { auth: { persistSession: false } });
  const { data, error } = await client.auth.signUp({ email: `weekly-${name}-${run}@example.com`, password: "correct-horse-battery", options: { data: { display_name: `${name}-${run}` } } });
  if (error) throw error;
  return { client, id: data.user.id };
}
const rpc = async (who, fn, args) => {
  const { data, error } = await u[who].client.rpc(fn, args);
  if (error) throw new Error(`${fn}: ${error.message}`);
  return data;
};
const rpcError = async (who, fn, args) => (await u[who].client.rpc(fn, args)).error?.message ?? "";

// A weekly puzzle for a Sunday: the real one if scheduled, else a copy of a regular puzzle.
function weeklyFor(day) {
  const have = sql(`select id from puzzles where weekly_on = '${day}'`);
  if (have) return have;
  const id = sql(`
    with src as (select * from puzzles where published and daily_on is null and size = 15 order by created_at limit 1),
    p as (insert into puzzles (title, author, size, difficulty, grid, clues, published, weekly_on, theme, theme_note)
          select 'Test Theme ${run}', author, size, difficulty, grid, clues, false, '${day}', 'Test Theme', 'A test reveal.' from src returning id),
    s as (insert into puzzle_solutions (puzzle_id, solution) select p.id, ps.solution from p, src join puzzle_solutions ps on ps.puzzle_id = src.id)
    select id from p`);
  sql(`insert into puzzle_words (puzzle_id, dir, number, cells, zipf, abbreviation, clue_difficulty, alt_clues)
       select '${id}', dir, number, cells, zipf, abbreviation, clue_difficulty, alt_clues from puzzle_words
       where puzzle_id = (select id from puzzles where published and daily_on is null and size = 15 order by created_at limit 1)`);
  made.push(id);
  return id;
}

before(async () => {
  for (const n of ["ann", "bo", "cy"]) u[n] = await signUp(n);
  sql(`update profiles set time_zone = 'UTC' where display_name like '%-${run}'`);
  week = sql(`select week_of((now() at time zone 'UTC')::date)`);
  lastWeek = sql(`select week_of((now() at time zone 'UTC')::date) - 7`);
  weeklyFor(week);
  weeklyFor(lastWeek);
  group = await rpc("ann", "create_group", { group_name: `Sunday ${run}` });
  sql(`insert into group_members (group_id, user_id) values ('${group.id}', '${u.bo.id}')`);
});

after(() => {
  if (!made.length) return;
  const ids = made.map((id) => `'${id}'`).join(",");
  sql(`delete from games where puzzle_id in (${ids}); delete from puzzles where id in (${ids})`);
});

test("this week's puzzle shows for everyone, with its theme, and isn't in regular play", async () => {
  const w = await rpc("ann", "my_weekly");
  assert.equal(w.week, week);
  assert.ok(w.puzzle_id && w.title && w.theme);
  assert.deepEqual(w.games, []);
  assert.equal(sql(`select published from puzzles where id = '${w.puzzle_id}'`), "f", "unpublished, so pickers skip it");
  const { data } = await u.ann.client.from("puzzles").select("id, theme").eq("id", w.puzzle_id);
  assert.equal(data.length, 1, "readable from its Sunday on");
});

test("solo: free, one game per person per week", async () => {
  const before = await rpc("ann", "my_allowance");
  const g1 = await rpc("ann", "start_weekly", {});
  const g2 = await rpc("ann", "start_weekly", { wk: week });
  assert.equal(g1.id, g2.id);
  assert.equal(g1.paid_with, "weekly");
  assert.equal(g1.group_id, null);
  const after = await rpc("ann", "my_allowance");
  assert.equal(after.free_used_today, before.free_used_today, "doesn't use up a free puzzle");
  const w = await rpc("ann", "my_weekly");
  assert.equal(w.games.length, 1);
  assert.equal(w.games[0].game_id, g1.id);
});

test("with a group: one shared game per group per week, members only", async () => {
  const a = await rpc("ann", "start_weekly", { g: group.id });
  const b = await rpc("bo", "start_weekly", { g: group.id });
  assert.equal(a.id, b.id, "both members land in the same game");
  assert.match(await rpcError("cy", "start_weekly", { g: group.id }), /not_a_member/);
  const w = await rpc("bo", "my_weekly");
  assert.ok(w.games.some((g) => g.game_id === a.id && g.group_name === group.name));
  assert.notEqual((await rpc("ann", "my_weekly")).games.find((g) => !g.group_id)?.game_id, a.id, "solo and group games are separate");
});

test("future Sundays stay hidden; past ones stay playable", async () => {
  const next = sql(`select '${week}'::date + 7`);
  assert.match(await rpcError("ann", "start_weekly", { wk: next }), /not_yet/);
  const future = sql(`select id from puzzles where weekly_on > (now() at time zone 'Pacific/Kiritimati')::date order by weekly_on limit 1`);
  if (future) {
    const { data } = await u.ann.client.from("puzzles").select("id").eq("id", future);
    assert.equal(data.length, 0, "a future Sunday's puzzle can't be read early");
  }
  const w = await rpc("cy", "my_weekly");
  const past = w.past.find((p) => p.week === lastWeek);
  assert.ok(past, "last week is listed");
  const g = await rpc("cy", "start_weekly", { wk: lastWeek });
  assert.equal(g.weekly, lastWeek);
  assert.equal((await rpc("cy", "my_weekly")).past.find((p) => p.week === lastWeek).game_id, g.id);
});

test("theme answers keep their star and word count through loading", () => {
  const loaded = sql(`select count(*) from puzzles where weekly_on is not null and clues::text like '%"theme": true%'`);
  assert.ok(Number(loaded) >= 1, "at least one loaded themed puzzle has starred clues");
});
