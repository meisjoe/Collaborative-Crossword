// Race mode: the same puzzle on private boards for everyone in a group;
// progress (squares filled, never letters) and finishing order for all.
import { test, before } from "node:test";
import assert from "node:assert/strict";
import { createClient } from "@supabase/supabase-js";
import { execSync } from "node:child_process";

const status = JSON.parse(execSync("npx supabase status -o json", { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }));
const service = createClient(status.API_URL, status.SERVICE_ROLE_KEY, { auth: { persistSession: false } });
const sql = (q) => execSync(`psql "${status.DB_URL}" -tA -v ON_ERROR_STOP=1`, { input: q, encoding: "utf8" }).trim();
const run = Date.now().toString(36);
const u = {};
let grp, race, games = {}, sol;

async function signUp(name) {
  const client = createClient(status.API_URL, status.ANON_KEY, { auth: { persistSession: false } });
  const { data, error } = await client.auth.signUp({ email: `race-${name}-${run}@example.com`, password: "correct-horse-battery", options: { data: { display_name: `${name}-${run}` } } });
  if (error) throw error;
  return { client, id: data.user.id };
}
const call = async (who, fn, args) => {
  const { data, error } = await u[who].client.rpc(fn, args);
  return { data, err: error?.message ?? null };
};
const status_ = async (who) => (await call(who, "race_status", { r: race })).data;

before(async () => {
  for (const n of ["ana", "ben", "cat", "out"]) u[n] = await signUp(n);
  const { data: prof } = await u.ana.client.from("profiles").select("friend_code").eq("id", u.ana.id).single();
  for (const n of ["ben", "cat"]) await u[n].client.rpc("add_friend_by_code", { code: prof.friend_code });
  const { data, error } = await u.ana.client.rpc("create_group", { group_name: "Racers", member_ids: [u.ben.id, u.cat.id] });
  if (error) throw error;
  grp = data.id;
});

test("starting a race: one paid board for the starter; the others are told", async () => {
  const before = (await call("ben", "my_allowance")).data.free_used_today;
  const { data: gm, err } = await call("ana", "start_race", { g: grp, want_difficulty: "easy" });
  assert.equal(err, null);
  assert.ok(gm.race_id);
  assert.equal(gm.group_id, null, "a private board");
  race = gm.race_id;
  games.ana = gm.id;
  sol = sql(`select solution from puzzle_solutions where puzzle_id = '${gm.puzzle_id}'`);
  const { data: notes } = await service.from("notifications_outbox").select("body, data").eq("user_id", u.ben.id).eq("group_id", grp);
  assert.ok(notes.some((n) => /started a .* race/.test(n.body) && n.data.url === `/race/${race}`));
  // Joining is free and gives the same puzzle; joining again carries on.
  const j1 = (await call("ben", "join_race", { r: race })).data, j2 = (await call("ben", "join_race", { r: race })).data;
  assert.equal(j1.id, j2.id);
  assert.equal(j1.puzzle_id, gm.puzzle_id);
  assert.equal(j1.paid_with, "race");
  assert.equal((await call("ben", "my_allowance")).data.free_used_today, before);
  games.ben = j1.id;
  assert.match((await call("out", "join_race", { r: race })).err, /not_found/);
  assert.match((await call("out", "race_status", { r: race })).err, /not_found/);
});

test("boards are private; progress shows squares filled", async () => {
  const open = [...sol].map((c, i) => (c === "#" ? null : i)).filter((i) => i !== null);
  await u.ben.client.from("game_cells").insert(open.slice(0, 5).map((i) => ({ game_id: games.ben, idx: i, letter: sol[i] })));
  // Ana can't see Ben's letters, or write on his board.
  assert.equal((await u.ana.client.from("game_cells").select("*").eq("game_id", games.ben)).data.length, 0);
  assert.ok((await u.ana.client.from("game_cells").insert({ game_id: games.ben, idx: open[6], letter: "A" })).error);
  const s = await status_("ana");
  assert.equal(s.total, open.length);
  const ben = s.racers.find((r) => r.user_id === u.ben.id);
  assert.equal(ben.filled, 5);
  assert.ok(!("letter" in ben));
  const cat = s.racers.find((r) => r.user_id === u.cat.id);
  assert.equal(cat.game_id, null, "Cat hasn't joined");
});

test("finishers ranked by their own time; group list shows the winner", async () => {
  const finish = (id, secs) => sql(`update games set started_at = now() - interval '${secs} seconds', completed_at = now() where id = '${id}'`);
  finish(games.ben, 240);
  finish(games.ana, 300);
  const s = await status_("cat");
  assert.deepEqual(s.racers.slice(0, 2).map((r) => [r.user_id, r.place, r.secs]), [[u.ben.id, 1, 240], [u.ana.id, 2, 300]]);
  const list = (await call("cat", "group_races", { g: grp })).data;
  const row = list.find((r) => r.id === race);
  assert.equal(row.racers, 2);
  assert.equal(row.finished, 2);
  assert.equal(row.winner_name, `ben-${run}`);
  assert.equal(row.my_game, null);
  // Ana was still racing when Ben finished, so she was told.
  const { data: notes } = await service.from("notifications_outbox").select("body").eq("user_id", u.ana.id).eq("group_id", grp);
  assert.ok(notes.some((n) => /finished the race first/.test(n.body)));
});

test("closed races can't be joined", async () => {
  sql(`update races set closes_at = now() - interval '1 minute' where id = '${race}'`);
  assert.match((await call("cat", "join_race", { r: race })).err, /race_closed/);
  // Racers can still open their board.
  assert.equal((await call("ben", "join_race", { r: race })).data.id, games.ben);
});
