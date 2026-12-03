// A finished group puzzle's scoreboard: everyone who scored, most points first;
// nothing while solving; only for people in the game.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createClient } from "@supabase/supabase-js";
import { execSync } from "node:child_process";

const status = JSON.parse(execSync("npx supabase status -o json", { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }));
const sql = (q) => execSync(`psql "${status.DB_URL}" -qtA -v ON_ERROR_STOP=1`, { input: q, encoding: "utf8" }).trim();
const run = Date.now().toString(36);

async function signUp(name) {
  const c = createClient(status.API_URL, status.ANON_KEY, { auth: { persistSession: false } });
  const { data, error } = await c.auth.signUp({ email: `sb-${name}-${run}@example.com`, password: "correct-horse-battery", options: { data: { display_name: `${name} ${run}` } } });
  if (error) throw error;
  const { data: p } = await c.from("profiles").select("*").eq("id", data.user.id).single();
  return { c, id: data.user.id, profile: p, name: `${name} ${run}` };
}
const rpc = async (u, fn, args) => {
  const { data, error } = await u.c.rpc(fn, args);
  if (error) throw new Error(error.message);
  return data;
};

test("scoreboard: hidden while solving, then everyone who scored, for players only", async () => {
  const ann = await signUp("ann"), ben = await signUp("ben"), cal = await signUp("cal"), out = await signUp("out");
  for (const u of [ben, cal]) await rpc(u, "add_friend_by_code", { code: ann.profile.friend_code });
  const grp = await rpc(ann, "create_group", { group_name: `Board ${run}`, member_ids: [ben.id, cal.id] });
  const game = await rpc(ann, "start_game", { g: grp.id, want_size: 15, want_difficulty: "easy" });
  const sol = sql(`select solution from puzzle_solutions where puzzle_id = '${game.puzzle_id}'`);
  const words = JSON.parse(sql(`select json_agg(cells order by dir, number) from puzzle_words where puzzle_id = '${game.puzzle_id}' and dir = 'across'`));
  const fill = (u, cells) => u.c.from("game_cells").upsert(cells.map((i) => ({ game_id: game.id, idx: i, letter: sol[i] })));

  // Ann types the first across word, Ben the rest. Cal watches.
  assert.equal((await fill(ann, words[0])).error, null);
  assert.deepEqual(await rpc(ann, "game_scoreboard", { gm: game.id }), [], "nothing while solving");
  assert.equal((await fill(ben, words.slice(1).flat())).error, null);
  const filled = new Set(words.flat());
  const rest = [...sol].map((ch, i) => (ch === "#" || filled.has(i) ? null : i)).filter((i) => i !== null);
  if (rest.length) assert.equal((await fill(ben, rest)).error, null); // squares only down words cover
  assert.ok(sql(`select completed_at from games where id = '${game.id}'`), "finished");
  // Every word's points count, including the one that finished it (and a whole batch at once).
  assert.equal(sql(`select count(*) from score_events where game_id = '${game.id}' and not settled`), "0");

  const board = await rpc(cal, "game_scoreboard", { gm: game.id });
  assert.deepEqual(board.map((r) => r.display_name), [ben.name, ann.name], "most points first; Cal scored nothing");
  assert.ok(board[0].points > board[1].points && board[1].points > 0);
  assert.ok(board[1].words >= 1);
  const mine = await rpc(ann, "my_game_points", { gm: game.id });
  assert.equal(board.find((r) => r.user_id === ann.id).points, mine, "matches your own points");
  await assert.rejects(rpc(out, "game_scoreboard", { gm: game.id }), /not_a_player/);
});
