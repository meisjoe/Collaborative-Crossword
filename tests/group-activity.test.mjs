// my_group_activity: when each of my groups last had something happen, for
// sorting the Groups tab by recent activity.
import { test, before } from "node:test";
import assert from "node:assert/strict";
import { createClient } from "@supabase/supabase-js";
import { execSync } from "node:child_process";

const status = JSON.parse(execSync("npx supabase status -o json", { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }));
const sql = (q) => execSync(`psql "${status.DB_URL}" -tA -v ON_ERROR_STOP=1`, { input: q, encoding: "utf8" }).trim();
const run = Date.now().toString(36);
const u = {};
const g = {};

async function signUp(name) {
  const client = createClient(status.API_URL, status.ANON_KEY, { auth: { persistSession: false } });
  const { data, error } = await client.auth.signUp({ email: `activity-${name}-${run}@example.com`, password: "correct-horse-battery", options: { data: { display_name: `${name}-${run}` } } });
  if (error) throw error;
  return { client, id: data.user.id };
}
const activity = async (who) => {
  const { data, error } = await u[who].client.rpc("my_group_activity");
  if (error) throw error;
  return Object.fromEntries(data.map((r) => [r.group_id, new Date(r.last_activity).getTime()]));
};
const ago = (days) => `now() - interval '${days} days'`;

before(async () => {
  for (const n of ["ann", "bo"]) u[n] = await signUp(n);
  for (const n of ["quiet", "chatty", "playing"]) {
    const { data } = await u.ann.client.rpc("create_group", { group_name: `${n} ${run}` });
    g[n] = data.id;
    sql(`update groups set created_at = ${ago(10)} where id = '${g[n]}'; update group_members set joined_at = ${ago(10)} where group_id = '${g[n]}'`);
  }
  sql(`insert into messages (group_id, user_id, body, created_at) values ('${g.chatty}', '${u.ann.id}', 'hello', ${ago(2)})`);
  // A puzzle started 9 days ago, with a letter played now (the cell trigger stamps the time).
  const puzzle = sql(`select id from puzzles limit 1`);
  const game = sql(`insert into games (puzzle_id, group_id, started_by, started_at, paid_with) values ('${puzzle}', '${g.playing}', '${u.ann.id}', ${ago(9)}, 'free') returning id`).split("\n")[0];
  // The first white square (square 0 may be black).
  sql(`insert into game_cells (game_id, idx, letter, filled_by, updated_at)
    select '${game}', strpos(s.solution, regexp_replace(s.solution, '^#*(.).*$', '\\1')) - 1, 'A', '${u.ann.id}', now()
    from puzzle_solutions s where s.puzzle_id = '${puzzle}'`);
});

test("chat and letters played count as activity; otherwise when the group was made", async () => {
  const a = await activity("ann");
  const day = 86400000;
  assert.ok(Math.abs(Date.now() - a[g.quiet] - 10 * day) < 60000, "quiet group: when it was made");
  assert.ok(Math.abs(Date.now() - a[g.chatty] - 2 * day) < 60000, "chatty group: the message");
  assert.ok(Date.now() - a[g.playing] < 60000, "playing group: the letter, not the puzzle start");
  const order = Object.keys(a).sort((x, y) => a[y] - a[x]);
  assert.deepEqual(order, [g.playing, g.chatty, g.quiet]);
});

test("someone joining counts, and only my own groups are listed", async () => {
  assert.deepEqual(await activity("bo"), {}, "bo is in none of them");
  sql(`insert into group_members (group_id, user_id) values ('${g.quiet}', '${u.bo.id}')`);
  const a = await activity("ann");
  assert.ok(Date.now() - a[g.quiet] < 60000, "bo joining just now");
  assert.deepEqual(Object.keys(await activity("bo")), [g.quiet]);
});
