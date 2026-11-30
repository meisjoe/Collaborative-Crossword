// Offline play: downloads, syncing letters typed offline, who gets each word.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createClient } from "@supabase/supabase-js";
import { execSync } from "node:child_process";

const status = JSON.parse(execSync("npx supabase status -o json", { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }));
const admin = createClient(status.API_URL, status.SERVICE_ROLE_KEY, { auth: { persistSession: false } });
const sql = (q) => execSync(`psql "${status.DB_URL}" -tA -v ON_ERROR_STOP=1`, { input: q, encoding: "utf8" }).trim();
const run = Date.now().toString(36);
const u = {};
const ids = [];
let group;

async function signUp(name) {
  const client = createClient(status.API_URL, status.ANON_KEY, { auth: { persistSession: false } });
  const { data, error } = await client.auth.signUp({
    email: `off-${name}-${run}@example.com`,
    password: "correct-horse-battery",
    options: { data: { display_name: `${name}-${run}` } },
  });
  if (error) throw error;
  const { data: profile } = await client.from("profiles").select("*").eq("id", data.user.id).single();
  return { client, id: data.user.id, profile, email: `off-${name}-${run}@example.com` };
}
// The same player on another device: its own sign-in, sending a device id.
async function onDevice(user, device) {
  const client = createClient(status.API_URL, status.ANON_KEY, {
    auth: { persistSession: false },
    global: { headers: { "x-device-id": device } },
  });
  const { error } = await client.auth.signInWithPassword({ email: user.email, password: "correct-horse-battery" });
  if (error) throw error;
  return { ...user, client };
}
async function rpc(user, fn, args) {
  const { data, error } = await user.client.rpc(fn, args);
  if (error) throw new Error(error.message);
  return data;
}
const type = (user, game, idx, letter) => user.client.from("game_cells").upsert({ game_id: game.id, idx, letter });
const ago = (min) => new Date(Date.now() - min * 60e3).toISOString();
// Letters typed one second apart, starting `min` minutes ago.
const typed = (min, pairs) => pairs.map(([i, l], k) => ({ i, l, t: new Date(Date.now() - min * 60e3 + k * 1000).toISOString() }));
const packedAt = (user, iso) => sql(`delete from offline_packs where user_id = '${user.id}'; insert into offline_packs values ('${user.id}', '${iso}')`);
const events = async (game) =>
  (await admin.from("score_events").select("user_id, dir, number").eq("game_id", game.id).order("dir").order("number")).data;

// 3x3 with a black centre:  C A T / A # E / B E E
before(async () => {
  for (const n of ["ann", "ben", "cat", "dan"]) u[n] = await signUp(n);
  await admin.from("subscriptions").insert({ user_id: u.ann.id, active_until: new Date(Date.now() + 864e5).toISOString(), source: "web" });
  for (let i = 0; i < 10; i++) {
    const { data: pz } = await admin
      .from("puzzles")
      .insert({ title: `Offline ${run} ${i}`, size: 3, difficulty: "easy", grid: [[1, 0, 2], [0, "#", 0], [3, 0, 0]], clues: { across: [], down: [] } })
      .select()
      .single();
    ids.push(pz.id);
    await admin.from("puzzle_solutions").insert({ puzzle_id: pz.id, solution: "CATA#EBEE" });
    await admin.from("puzzle_words").insert([
      { puzzle_id: pz.id, dir: "across", number: 1, cells: [0, 1, 2], zipf: 5.0, clue_difficulty: 1 },
      { puzzle_id: pz.id, dir: "across", number: 3, cells: [6, 7, 8], zipf: 5.0, clue_difficulty: 1 },
      { puzzle_id: pz.id, dir: "down", number: 1, cells: [0, 3, 6], zipf: 5.0, clue_difficulty: 1 },
      { puzzle_id: pz.id, dir: "down", number: 2, cells: [2, 5, 8], zipf: 5.0, clue_difficulty: 1 },
    ]);
  }
  await rpc(u.ben, "add_friend_by_code", { code: u.ann.profile.friend_code });
  group = await rpc(u.ann, "create_group", { group_name: "Offline", member_ids: [u.ben.id] });
});

after(() => {
  sql(`update puzzles set published = false where id in (${ids.map((i) => `'${i}'`).join(",")})`);
});

test("a download holds unplayed puzzles and the games in progress", async () => {
  const game = await rpc(u.ann, "start_game", { g: group.id, want_puzzle: ids[0] });
  await type(u.ann, game, 0, "C");
  const pack = await rpc(u.ann, "offline_pack", { have: [ids[1], ids[0]], per_level: 5 });
  assert.ok(pack.packed_at);
  const mine = pack.games.find((x) => x.game.id === game.id);
  assert.ok(mine, "game in progress is included");
  assert.equal(mine.puzzle.id, ids[0]);
  assert.deepEqual(mine.cells.map((c) => [c.idx, c.letter]), [[0, "C"]]);
  assert.deepEqual(pack.drop, [ids[0]], "a puzzle played since is dropped");
  assert.ok(pack.puzzles.every((p) => p.id !== ids[0] && p.id !== ids[1]));
  assert.ok(!("solution" in (pack.puzzles[0] ?? {})), "answers never leave the server");
  assert.ok(pack.puzzles.length <= 20, "5 per level: easy, medium, hard, expert");
  assert.ok(pack.game_ids.includes(game.id));
  // A later download only sends games that changed since the last one.
  const again = await rpc(u.ann, "offline_pack", { have: [], per_level: 0, games_since: pack.packed_at });
  assert.ok(again.game_ids.includes(game.id));
  assert.ok(!again.games.some((x) => x.game.id === game.id), "unchanged game not re-sent");
  await type(u.ann, game, 1, "A");
  const third = await rpc(u.ann, "offline_pack", { have: [], per_level: 0, games_since: again.packed_at });
  assert.ok(third.games.some((x) => x.game.id === game.id), "changed game re-sent");
});

test("whoever finished a word first gets it, even if they synced later", async () => {
  const game = (await admin.from("games").select("*").eq("puzzle_id", ids[0]).single()).data;
  await packedAt(u.ann, ago(60));
  // Ben solves CAT online now; Ann solved it on a plane half an hour ago.
  for (const [i, l] of [[0, "C"], [1, "A"], [2, "T"]]) await type(u.ben, game, i, l);
  assert.deepEqual(await events(game), [{ user_id: u.ben.id, dir: "across", number: 1 }]);
  const out = await rpc(u.ann, "sync_offline", {
    payload: { games: [{ local_id: "a", game_id: game.id, entries: typed(30, [[0, "C"], [1, "A"], [2, "T"]]) }] },
  });
  const { local_id, status: st, game_id, flagged } = out.results[0];
  assert.deepEqual({ local_id, st, game_id, flagged }, { local_id: "a", st: "synced", game_id: game.id, flagged: false });
  assert.ok(out.server_time, "the server's time comes back so devices can correct their clocks");
  assert.deepEqual(await events(game), [{ user_id: u.ann.id, dir: "across", number: 1 }]);
  const { data: cells } = await admin.from("game_cells").select("idx, filled_by").eq("game_id", game.id).order("idx");
  assert.deepEqual(cells.map((c) => c.filled_by), [u.ann.id, u.ann.id, u.ann.id], "the squares take the first solver's colour");
});

test("a later offline solve doesn't take a word someone already had", async () => {
  const game = (await admin.from("games").select("*").eq("puzzle_id", ids[0]).single()).data;
  for (const [i, l] of [[6, "B"], [7, "E"], [8, "E"]]) await type(u.ben, game, i, l);
  // Ann's offline BEE came after Ben's (her clock says a few seconds from now).
  const later = [[6, "B"], [7, "E"], [8, "E"]].map(([i, l], k) => ({ i, l, t: new Date(Date.now() + 5000 + k * 1000).toISOString() }));
  await rpc(u.ann, "sync_offline", { payload: { games: [{ local_id: "b", game_id: game.id, entries: later }] } });
  const bee = (await events(game)).find((e) => e.dir === "across" && e.number === 3);
  assert.equal(bee.user_id, u.ben.id);
});

test("letters from before this week began go on the board but earn nothing", async () => {
  const game = await rpc(u.ann, "start_game", { g: group.id, want_puzzle: ids[1] });
  const weekStart = new Date(sql(`select to_json(player_week_resets_at('${u.ann.id}') - interval '7 days')`).replace(/"/g, ""));
  await packedAt(u.ann, new Date(weekStart.getTime() - 2 * 3600e3).toISOString());
  const late = [[6, "B"], [7, "E"], [8, "E"]].map(([i, l], k) => ({ i, l, t: new Date(weekStart.getTime() - 3600e3 + k * 1000).toISOString() }));
  const out = await rpc(u.ann, "sync_offline", { payload: { games: [{ local_id: "c", game_id: game.id, entries: late }] } });
  assert.equal(out.results[0].flagged, false);
  const { data: cells } = await admin.from("game_cells").select("idx, letter").eq("game_id", game.id).order("idx");
  assert.deepEqual(cells.map((c) => c.letter), ["B", "E", "E"]);
  assert.deepEqual(await events(game), []);
});

test("games started offline are charged to the day they began; out of starts, they don't count", async () => {
  await packedAt(u.ben, ago(120));
  const solve = typed(60, [[0, "C"], [1, "A"], [2, "T"], [3, "A"], [5, "E"], [6, "B"], [7, "E"], [8, "E"]]);
  const games = [2, 3, 4, 5].map((n, k) => ({ local_id: `n${k}`, puzzle_id: ids[n], group_id: null, started_at: ago(61), entries: k === 0 ? solve : [] }));
  const out = await rpc(u.ben, "sync_offline", { payload: { games } });
  assert.deepEqual(out.results.map((r) => r.status), ["synced", "synced", "synced", "unpaid"], "three free starts a day");
  const { data: g } = await admin.from("games").select("*").eq("id", out.results[0].game_id).single();
  assert.equal(g.paid_with, "free");
  assert.equal(new Date(g.started_at).getTime(), new Date(games[0].started_at).getTime());
  assert.ok(g.completed_at, "finished offline");
  assert.ok(new Date(g.completed_at) < new Date(Date.now() - 50 * 60e3), "finished when the last letter was typed");
  assert.equal(await rpc(u.ben, "my_game_points", { gm: g.id }), 12, "four 3-point words, settled");
  // Syncing the same puzzle again (say, from a second device) is refused.
  const again = await rpc(u.ben, "sync_offline", { payload: { games: [{ local_id: "z", puzzle_id: ids[2], started_at: ago(5), entries: [] }] } });
  assert.equal(again.results[0].status, "already_played");
});

test("times out of order are flagged: they count as typed at sync and score nothing", async () => {
  const game = await rpc(u.ann, "start_game", { want_puzzle: ids[6] });
  await packedAt(u.ann, ago(60));
  const backwards = typed(10, [[0, "C"], [1, "A"], [2, "T"]]).reverse();
  const out = await rpc(u.ann, "sync_offline", { payload: { games: [{ local_id: "f", game_id: game.id, entries: backwards }] } });
  assert.equal(out.results[0].flagged, true);
  assert.deepEqual(await events(game), []);
  assert.equal(sql(`select bool_or(scores) from cell_entries where game_id = '${game.id}' and offline`), "f");
});

// ---------------------------------------------------------------- several devices

const devicePack = (user, device, iso) => sql(`insert into offline_packs (user_id, packed_at, device) values ('${user.id}', '${iso}', '${device}')`);

test("each device has its own last download, so another device staying online doesn't spoil a flight", async () => {
  const phone = await onDevice(u.cat, "phone");
  const game = await rpc(phone, "start_game", { want_puzzle: ids[7] });
  sql(`delete from offline_packs where user_id = '${u.cat.id}'`);
  await devicePack(u.cat, "phone", ago(60));
  await devicePack(u.cat, "laptop", ago(5)); // the laptop at home kept refreshing
  const out = await rpc(phone, "sync_offline", { payload: { games: [{ local_id: "p", game_id: game.id, entries: typed(30, [[0, "C"], [1, "A"], [2, "T"]]) }] } });
  assert.equal(out.results[0].flagged, false);
  assert.deepEqual((await events(game)).map((e) => e.user_id), [u.cat.id]);
});

test("group games: offline letters typed after the player was online on another device get no head start", async () => {
  const phone = await onDevice(u.ann, "phone");
  const game = await rpc(u.ann, "start_game", { g: group.id, want_puzzle: ids[8] });
  sql(`delete from offline_packs where user_id = '${u.ann.id}'`);
  await devicePack(u.ann, "phone", ago(60));
  await devicePack(u.ann, "tablet", ago(20)); // online on the tablet, able to watch the board
  for (const [i, l] of [[0, "C"], [1, "A"], [2, "T"]]) await type(u.ben, game, i, l);
  const out = await rpc(phone, "sync_offline", { payload: { games: [{ local_id: "g", game_id: game.id, entries: typed(10, [[0, "C"], [1, "A"], [2, "T"]]) }] } });
  assert.equal(out.results[0].flagged, false);
  assert.deepEqual((await events(game)).map((e) => e.user_id), [u.ben.id], "Ben keeps the word");
  // Letters from before the tablet came online keep their times.
  const bee = typed(40, [[6, "B"], [7, "E"], [8, "E"]]);
  await rpc(phone, "sync_offline", { payload: { games: [{ local_id: "g", game_id: game.id, entries: bee }] } });
  const owner = (await events(game)).find((e) => e.dir === "across" && e.number === 3);
  assert.equal(owner?.user_id, u.ann.id);
});

test("two devices are given different puzzles to keep", async () => {
  sql(`update app_config set value = '3' where key = 'pool_size'`);
  try {
    const phone = await onDevice(u.dan, "phone");
    const laptop = await onDevice(u.dan, "laptop");
    const a = await rpc(phone, "offline_pack", { have: [], per_level: 5 });
    const b = await rpc(laptop, "offline_pack", { have: [], per_level: 5 });
    assert.ok(a.puzzles.length > 0);
    const onPhone = new Set(a.puzzles.map((p) => p.id));
    assert.ok(b.puzzles.every((p) => !onPhone.has(p.id)), "no puzzle on both");
  } finally {
    sql(`update app_config set value = '15' where key = 'pool_size'`);
  }
});

test("a sync says when letters arrived from elsewhere since the device last looked", async () => {
  const phone = await onDevice(u.dan, "phone");
  const laptop = await onDevice(u.dan, "laptop");
  const game = await rpc(phone, "start_game", { want_puzzle: ids[9] });
  const first = await rpc(phone, "sync_offline", { payload: { games: [{ local_id: "s", game_id: game.id, entries: typed(1, [[0, "C"]]) }] } });
  assert.equal(first.results[0].others, false);
  await rpc(laptop, "sync_offline", { payload: { games: [{ local_id: "s", game_id: game.id, known: first.results[0].latest, entries: typed(0.5, [[1, "A"]]) }] } });
  const again = await rpc(phone, "sync_offline", { payload: { games: [{ local_id: "s", game_id: game.id, known: first.results[0].latest, entries: typed(0.2, [[2, "T"]]) }] } });
  assert.equal(again.results[0].others, true);
  const next = await rpc(phone, "sync_offline", { payload: { games: [{ local_id: "s", game_id: game.id, known: again.results[0].latest, entries: typed(0.1, [[3, "A"]]) }] } });
  assert.equal(next.results[0].others, false);
});
