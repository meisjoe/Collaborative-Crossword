// Leaderboards, word points, regions and weekly prizes, against the local stack.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createClient } from "@supabase/supabase-js";
import { execSync } from "node:child_process";

const status = JSON.parse(execSync("npx supabase status -o json", { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }));
const admin = createClient(status.API_URL, status.SERVICE_ROLE_KEY, { auth: { persistSession: false } });
const sql = (q) => execSync(`psql "${status.DB_URL}" -tA -v ON_ERROR_STOP=1`, { input: q, encoding: "utf8" }).trim();
const run = Date.now().toString(36);
const u = {};

async function signUp(name) {
  const client = createClient(status.API_URL, status.ANON_KEY, { auth: { persistSession: false } });
  const { data, error } = await client.auth.signUp({
    email: `lb-${name}-${run}@example.com`,
    password: "correct-horse-battery",
    options: { data: { display_name: `${name}-${run}` } },
  });
  if (error) throw error;
  const { data: profile } = await client.from("profiles").select("*").eq("id", data.user.id).single();
  return { client, id: data.user.id, profile };
}
async function rpc(user, fn, args) {
  const { data, error } = await user.client.rpc(fn, args);
  if (error) throw new Error(error.message);
  return data;
}
const type = (user, game, idx, letter) => user.client.from("game_cells").upsert({ game_id: game.id, idx, letter });
// Prize tests share Ohio/California; each starts from a clean slate of test data.
const resetPrizeData = () =>
  sql(`delete from score_events where dir in ('x', 'y', 'm', 'h', 't', 'w');
       delete from prize_passes where region in ('${EAST}', '${PACIFIC}');`);
const setTz = async (user, tz) => {
  const { error } = await user.client.from("profiles").update({ time_zone: tz }).eq("id", user.id);
  if (error) throw new Error(error.message);
};
const EAST = sql("select region_for_tz('America/New_York')");
const PACIFIC = sql("select region_for_tz('America/Los_Angeles')");
// What's been recorded for a player in a game (base points, before help penalties), read as the server.
const myEvents = async (user, game) =>
  (await admin.from("score_events").select("dir, number, base_points").eq("game_id", game.id).eq("user_id", user.id).order("dir").order("number"))
    .data.map((e) => ({ dir: e.dir, number: e.number, points: e.base_points }));
const settleAll = () => sql("select settle_events(null, null)");

// 3x3 with a black centre:  C A T / A # E / B E E
let puzzleId;
const lbIds = [];
let game;
before(async () => {
  // Test-only: scores these tests insert by hand (without base_points) count as already settled.
  sql(`create or replace function test_only_settled_rows() returns trigger language plpgsql as $f$
       begin if new.base_points is null then new.base_points := new.points; new.settled := true; end if; return new; end $f$;
       drop trigger if exists test_only_settled_rows on score_events;
       create trigger test_only_settled_rows before insert on score_events for each row execute function test_only_settled_rows();`);
  for (const n of ["ann", "ben", "cat"]) u[n] = await signUp(n);
  // Ann and Ben's phones are on Eastern time; Cat's is on Pacific.
  await setTz(u.ann, "America/New_York");
  await setTz(u.ben, "America/Detroit");
  await setTz(u.cat, "America/Los_Angeles");
  await admin.from("puzzles").update({ published: false }).eq("size", 3);
  const { data: pz } = await admin
    .from("puzzles")
    .insert({ title: `LB ${run}`, size: 3, difficulty: "easy", grid: [[1, 0, 2], [0, "#", 0], [3, 0, 0]], clues: { across: [], down: [] } })
    .select()
    .single();
  puzzleId = pz.id;
  // Identical copies for later tests, since nobody is offered a puzzle they've seen.
  for (let i = 0; i < 6; i++) {
    const { data: copy } = await admin
      .from("puzzles")
      .insert({ title: `LB ${run} copy ${i}`, size: 3, difficulty: "easy", published: false, grid: [[1, 0, 2], [0, "#", 0], [3, 0, 0]], clues: { across: [], down: [] } })
      .select()
      .single();
    lbIds.push(copy.id);
  }
  for (const id of [puzzleId, ...lbIds]) {
    await admin.from("puzzle_solutions").insert({ puzzle_id: id, solution: "CATA#EBEE" });
    await admin.from("puzzle_words").insert([
      { puzzle_id: id, dir: "across", number: 1, cells: [0, 1, 2], zipf: 5.0, clue_difficulty: 1 }, // CAT: 3 x 1 x 1 = 3
      { puzzle_id: id, dir: "across", number: 3, cells: [6, 7, 8], zipf: 3.0, clue_difficulty: 3 }, // BEE: 3 x 1.5 x 2 = 9
      { puzzle_id: id, dir: "down", number: 1, cells: [0, 3, 6], zipf: 2.0, clue_difficulty: 2 },   // CAB: 3 x 2 x 1.5 = 9
      { puzzle_id: id, dir: "down", number: 2, cells: [2, 5, 8], zipf: 4.0, clue_difficulty: 2 },   // TEE: 3 x 1.25 x 1.5 = 6
    ]);
  }
  await rpc(u.ben, "add_friend_by_code", { code: u.ann.profile.friend_code });
  const g = await rpc(u.ann, "create_group", { group_name: "LB", member_ids: [u.ben.id] });
  game = await rpc(u.ann, "start_game", { g: g.id, want_size: 3 });
  assert.equal(game.puzzle_id, puzzleId);
  await admin.from("puzzles").update({ published: true }).in("id", lbIds);
});

// Leave no test puzzles in the library (they'd be offered to real players locally).
after(() => sql(`update puzzles set published = false where id in (${[puzzleId, ...lbIds].map((i) => `'${i}'`).join(",")})`));

test("points formula: letters x rarity x clue difficulty", () => {
  assert.equal(sql("select word_points(7, 3.5, false, 2::smallint)"), "13"); // LETTUCE-like
  assert.equal(sql("select word_points(5, 1.5, false, 3::smallint)"), "20"); // rare + tricky clue
  assert.equal(sql("select word_points(4, 2.0, true, 1::smallint)"), "4"); // abbreviations get no rarity bonus
});

test("a correct word scores for whoever typed it", async () => {
  for (const [i, l] of [[0, "C"], [1, "A"], [2, "T"]]) await type(u.ann, game, i, l);
  assert.deepEqual(await myEvents(u.ann, game), [{ dir: "across", number: 1, points: 3 }]);
});

test("a wrong word scores nothing until it's fixed", async () => {
  await type(u.ben, game, 6, "B");
  await type(u.ben, game, 7, "E");
  await type(u.ann, game, 8, "X");
  assert.deepEqual(await myEvents(u.ben, game), []);
  await type(u.ann, game, 8, "E"); // Ann finishes it, but Ben typed 2 of 3 letters
  assert.deepEqual(await myEvents(u.ben, game), [{ dir: "across", number: 3, points: 9 }]);
});

test("ties go to whoever finished the word", async () => {
  // CAB: C by Ann, B by Ben; Ben finishes with A -> Ben 2, Ann 1 -> Ben.
  await type(u.ben, game, 3, "A");
  const ben = await myEvents(u.ben, game);
  assert.ok(ben.some((e) => e.dir === "down" && e.number === 1 && e.points === 9));
});

test("revealed words score nothing", async () => {
  await rpc(u.ann, "reveal_cells", { gm: game.id, cells: [5] });
  // TEE: T (Ann), E revealed, E (Ann) -> complete but contains a reveal.
  const ann = await myEvents(u.ann, game);
  assert.ok(!ann.some((e) => e.dir === "down" && e.number === 2));
});

test("no points for replaying a puzzle you've scored", async () => {
  await admin.from("subscriptions").insert({ user_id: u.ann.id, active_until: new Date(Date.now() + 864e5).toISOString(), source: "web" });
  // She can't be offered it again...
  await assert.rejects(rpc(u.ann, "start_game", { want_puzzle: puzzleId }), /puzzle_already_seen/);
  // ...and even if a replay existed (e.g. from before this rule), it scores nothing.
  const { data: again } = await admin.from("games").insert({ puzzle_id: puzzleId, started_by: u.ann.id, paid_with: "subscription" }).select().single();
  for (const [i, l] of [[0, "C"], [1, "A"], [2, "T"]]) await type(u.ann, again, i, l);
  assert.deepEqual(await myEvents(u.ann, again), []);
});

test("region comes from the device's time zone", async () => {
  const region = async (user) => (await user.client.from("profiles").select("region, regions!profiles_region_fkey(name)").eq("id", user.id).single()).data;
  assert.deepEqual(await region(u.ann), { region: EAST, regions: { name: "Eastern Time (US & Canada)" } });
  assert.equal((await region(u.ben)).region, EAST, "Detroit keeps Eastern time too");
  assert.equal((await region(u.cat)).regions.name, "Pacific Time (US & Canada)");

  const name = (tz) => sql(`select name from regions where code = region_for_tz('${tz}')`);
  // Create these regions first: a query can't see regions it creates itself.
  sql("select region_for_tz('America/Phoenix'), region_for_tz('America/Denver'), region_for_tz('Asia/Kathmandu'), region_for_tz('Europe/Dublin')");
  assert.equal(name("America/Phoenix"), "Arizona", "no daylight saving: its own region");
  assert.equal(name("America/Denver"), "Mountain Time (US & Canada)");
  assert.equal(name("Europe/Dublin"), "UK, Ireland & Portugal");
  assert.equal(name("Asia/Kathmandu"), "Nepal");

  // Travel: change the phone's time zone and the region follows.
  await setTz(u.ann, "Europe/London");
  assert.equal((await region(u.ann)).regions.name, "UK, Ireland & Portugal");
  await setTz(u.ann, "America/New_York");

  const direct = await u.ann.client.from("profiles").update({ region: PACIFIC }).eq("id", u.ann.id);
  assert.ok(direct.error, "region can't be set directly");
  const bad = await u.ann.client.from("profiles").update({ time_zone: "Mars/Olympus" }).eq("id", u.ann.id);
  assert.ok(bad.error, "only real time zones");
});

test("points count toward the region you scored them in", async () => {
  const { data } = await admin.from("score_events").select("region").eq("user_id", u.ben.id);
  assert.ok(data.length && data.every((e) => e.region === EAST));
});

// For a few hours each Saturday night, New York has started its new week while
// California hasn't. Tests that compare players across those regions skip then.
const splitWeek = () => sql("select week_of(now(), 'America/New_York') <> week_of(now(), 'America/Los_Angeles')") === "t";
const SPLIT_NOTE = "US regions are in different weeks right now (Saturday night); run again later";

test("leaderboards: global, region, friends", async (t) => {
  if (splitWeek()) return t.skip(SPLIT_NOTE);
  settleAll();
  const global = await rpc(u.cat, "leaderboard", { scope: "global" });
  const ids = global.map((r) => r.user_id);
  assert.ok(ids.includes(u.ann.id) && ids.includes(u.ben.id), "scorers are on the global board");
  const benRow = global.find((r) => r.user_id === u.ben.id);
  const annRow = global.find((r) => r.user_id === u.ann.id);
  assert.equal(benRow.points, 18);
  assert.equal(annRow.points, 3);
  assert.ok(benRow.rank < annRow.rank);
  assert.ok(global.some((r) => r.user_id === u.cat.id && r.is_me), "you always see your own row, even at 0");

  const ohio = (await rpc(u.ann, "leaderboard", { scope: "region" })).map((r) => r.user_id);
  assert.ok(ohio.includes(u.ann.id) && ohio.includes(u.ben.id), "Ohio players are on the Ohio board");
  assert.ok(!ohio.includes(u.cat.id), "California players aren't");
  const friends = await rpc(u.ann, "leaderboard", { scope: "friends" });
  assert.deepEqual(new Set(friends.map((r) => r.user_id)), new Set([u.ann.id, u.ben.id]));
  const catFriends = await rpc(u.cat, "leaderboard", { scope: "friends" });
  assert.deepEqual(catFriends.map((r) => r.user_id), [u.cat.id]);
  assert.equal(await rpc(u.ben, "my_week_points"), 18);
});

test("each region's week ends Saturday at midnight in its own time zone", () => {
  const ny = "America/New_York";
  assert.equal(sql(`select week_of('2026-11-28 23:59 ${ny}', '${ny}')`), "2026-11-22");
  assert.equal(sql(`select week_of('2026-11-29 00:01 ${ny}', '${ny}')`), "2026-11-29");
  // That same moment is still Saturday evening in California.
  assert.equal(sql(`select week_of('2026-11-29 00:01 ${ny}', 'America/Los_Angeles')`), "2026-11-22");
  assert.equal(sql("select extract(dow from week_of(now(), 'Asia/Kolkata'))"), "0", "weeks start on Sunday");
  assert.equal(sql(`select time_zone from regions where code = '${PACIFIC}'`), "America/Los_Angeles");
});

test("your week follows your region's clock", async () => {
  const info = await rpc(u.cat, "my_week_info");
  assert.equal(info.time_zone, "America/Los_Angeles");
  assert.equal(info.region_name, "Pacific Time (US & Canada)");
  const resets = new Date(info.resets_at);
  // Resets at midnight Pacific = 08:00 UTC in winter (07:00 in summer).
  assert.ok([7, 8].includes(resets.getUTCHours()) && resets.getUTCDay() === 0);
});

test("prize: top player in each region gets a free week, once", async (t) => {
  if (splitWeek()) return t.skip(SPLIT_NOTE);
  resetPrizeData();
  // Pretend last week: in Ohio Ben 40, Ann 40 (Ann got there first); California Cat 5.
  const last = sql("select current_week() - 7");
  const at = (h) => `('${last}'::date + interval '${h} hours')`;
  sql(`delete from score_events where week = '${last}' and dir = 'x'`); // earlier test runs' fake scores
  sql(`insert into score_events (user_id, game_id, puzzle_id, dir, number, points, week, created_at, region) values
    ('${u.ann.id}', '${game.id}', '${puzzleId}', 'x', 1, 40, '${last}', ${at(10)}, '${EAST}'),
    ('${u.ben.id}', '${game.id}', '${puzzleId}', 'x', 2, 40, '${last}', ${at(20)}, '${EAST}'),
    ('${u.cat.id}', '${game.id}', '${puzzleId}', 'x', 3, 5, '${last}', ${at(30)}, '${PACIFIC}')`);
  // Nobody here has won yet this month (other runs' test users may have).
  sql(`delete from prize_passes where user_id in ('${u.ann.id}', '${u.ben.id}', '${u.cat.id}')`);
  // Only this test's regions matter; other regions may have winners from other runs.
  sql(`delete from prize_passes where week = '${last}' and region in ('${EAST}', '${PACIFIC}')`);
  const awarded = Number(sql("select award_weekly_prizes()"));
  assert.ok(awarded >= 2);
  assert.equal(sql("select award_weekly_prizes()"), "0", "running again awards nothing new");

  const annPrize = await rpc(u.ann, "my_latest_prize");
  assert.equal(annPrize.region, EAST);
  assert.equal(annPrize.points, 40);
  const benPrize = await rpc(u.ben, "my_latest_prize");
  assert.equal(benPrize.region, EAST, "tied first place: Ben wins too");
  assert.equal(benPrize.points, 40);

  const catAllowance = await rpc(u.cat, "my_allowance");
  assert.ok(catAllowance.prize_until, "Cat won California");
  const days = (new Date(catAllowance.prize_until) - Date.now()) / 864e5;
  assert.ok(days > 6.9 && days <= 7.01);
  const g = await rpc(u.cat, "start_game", { want_size: 3 });
  assert.equal(g.paid_with, "prize");

  const winners = await rpc(u.cat, "weekly_winners");
  assert.ok(winners.some((w) => w.region === PACIFIC && w.points === 5));
});

test("prizes go out region by region as each hits Saturday midnight", () => {
  resetPrizeData();
  // Use this week. Ann (Ohio, Eastern) and Cat (California, Pacific) lead their regions.
  const wk = sql(`select week_of(now(), 'America/New_York')`);
  sql(`delete from score_events where dir = 'y';
       delete from prize_passes where week = '${wk}' and region in ('${EAST}', '${PACIFIC}');
       delete from prize_passes where user_id in ('${u.ann.id}', '${u.cat.id}');
       insert into score_events (user_id, game_id, puzzle_id, dir, number, points, week, region) values
         ('${u.ann.id}', '${game.id}', '${puzzleId}', 'y', 1, 100000, '${wk}', '${EAST}'),
         ('${u.cat.id}', '${game.id}', '${puzzleId}', 'y', 2, 100000, '${wk}', '${PACIFIC}')`);
  const won = (region) => sql(`select count(*) from prize_passes where week = '${wk}' and region = '${region}'`);

  // Saturday 11:30pm Eastern: nobody's week is over yet.
  sql(`select award_weekly_prizes(('${wk}'::date + 6 + time '23:30') at time zone 'America/New_York')`);
  assert.equal(won(EAST), "0");
  // Sunday 12:30am Eastern = Saturday 9:30pm Pacific: Ohio gets its prize, California waits.
  sql(`select award_weekly_prizes(('${wk}'::date + 7 + time '00:30') at time zone 'America/New_York')`);
  assert.equal(won(EAST), "1");
  assert.equal(won(PACIFIC), "0");
  assert.equal(sql(`select user_id from prize_passes where week = '${wk}' and region = '${EAST}'`), u.ann.id);
  // Sunday 12:30am Pacific: now California's winner gets theirs.
  sql(`select award_weekly_prizes(('${wk}'::date + 7 + time '00:30') at time zone 'America/Los_Angeles')`);
  assert.equal(won(PACIFIC), "1");
  const days = Number(sql(`select extract(epoch from ends_at - starts_at) / 86400 from prize_passes where week = '${wk}' and region = '${PACIFIC}'`));
  assert.equal(days, 7, "a week of unlimited puzzles");

  sql(`delete from prize_passes where week = '${wk}' and region in ('${EAST}', '${PACIFIC}'); delete from score_events where dir = 'y';`);
});

test("one prize per account per month: the next player gets it", () => {
  resetPrizeData();
  // Three November weeks in Ohio where Ann always scores most, then a December week.
  const ids = `'${u.ann.id}', '${u.ben.id}'`;
  sql(`delete from score_events where dir = 'm';
       delete from prize_passes where user_id in (${ids});
       delete from prize_passes where region = '${EAST}' and week in ('2026-11-01', '2026-11-08', '2026-11-29');`);
  const week = (wk, annPts, benPts) =>
    sql(`insert into score_events (user_id, game_id, puzzle_id, dir, number, points, week, region) values
      ('${u.ann.id}', '${game.id}', '${puzzleId}', 'm', ${Math.floor(Math.random() * 1e9)}, ${annPts}, '${wk}', '${EAST}'),
      ('${u.ben.id}', '${game.id}', '${puzzleId}', 'm', ${Math.floor(Math.random() * 1e9)}, ${benPts}, '${wk}', '${EAST}')`);
  const award = (sundayAfter) => sql(`select award_weekly_prizes(('${sundayAfter}'::date + time '00:30') at time zone 'America/New_York')`);
  const winner = (wk) => sql(`select user_id from prize_passes where region = '${EAST}' and week = '${wk}'`);

  week("2026-11-01", 900000, 800000);
  award("2026-11-08");
  assert.equal(winner("2026-11-01"), u.ann.id, "Ann wins her first November week");

  week("2026-11-08", 900000, 800000);
  award("2026-11-15");
  assert.equal(winner("2026-11-08"), u.ben.id, "Ann already won in November, so Ben (next) gets it");

  week("2026-11-29", 900000, 800000);
  award("2026-12-06");
  assert.equal(winner("2026-11-29"), u.ann.id, "December is a new month: Ann can win again");

  sql(`delete from prize_passes where region = '${EAST}' and week in ('2026-11-01', '2026-11-08', '2026-11-29');
       delete from score_events where dir = 'm';`);
});

test("home region: a week's points all count where you scored most of them", async () => {
  resetPrizeData();
  const wk = "2026-10-04";
  const ev = (who, pts, region, hoursIn) =>
    `('${who.id}', '${game.id}', '${puzzleId}', 'h', ${Math.floor(Math.random() * 1e9)}, ${pts}, '${wk}', '${region}', '${wk}'::date + interval '${hoursIn} hours')`;
  sql(`insert into score_events (user_id, game_id, puzzle_id, dir, number, points, week, region, created_at) values
    ${ev(u.ann, 30, EAST, 10)}, ${ev(u.ann, 20, PACIFIC, 50)},
    ${ev(u.cat, 45, PACIFIC, 20)},
    ${ev(u.ben, 10, EAST, 10)}, ${ev(u.ben, 10, PACIFIC, 60)}`);
  const board = async (user, scope) => (await rpc(user, "leaderboard", { scope, wk })).filter((r) => r.points > 0);

  const east = await board(u.ann, "region");
  assert.deepEqual(east.map((r) => [r.user_id, r.points]), [[u.ann.id, 50]], "Ann's trip points count at home in Eastern");
  const pacific = await board(u.cat, "region");
  assert.deepEqual(
    new Set(pacific.map((r) => r.user_id)),
    new Set([u.cat.id, u.ben.id]),
    "Ben split 10/10 and scored in Pacific most recently, so Pacific is his home",
  );
  assert.ok(!pacific.some((r) => r.user_id === u.ann.id), "Ann appears on one regional board only");
  const global = (await rpc(u.cat, "leaderboard", { scope: "global", wk })).filter((r) => [u.ann.id, u.cat.id].includes(r.user_id));
  assert.deepEqual(global.map((r) => [r.user_id, r.points, r.region]), [[u.ann.id, 50, EAST], [u.cat.id, 45, PACIFIC]]);
  sql("delete from score_events where dir = 'h'");
});

test("tied first place: everyone tied wins, unless they already won this month", async () => {
  resetPrizeData();
  const ev = (who, pts, wk, region = EAST) =>
    `('${who.id}', '${game.id}', '${puzzleId}', 't', ${Math.floor(Math.random() * 1e9)}, ${pts}, '${wk}', '${region}')`;
  const award = (sunday) => sql(`select award_weekly_prizes(('${sunday}'::date + time '00:30') at time zone 'America/New_York')`);
  const winners = (wk) => sql(`select string_agg(user_id::text, ',' order by user_id) from prize_passes where region = '${EAST}' and week = '${wk}'`).split(",").filter(Boolean);

  // Ann and Ben tie for first in Eastern.
  sql(`insert into score_events (user_id, game_id, puzzle_id, dir, number, points, week, region) values
    ${ev(u.ann, 50, "2026-10-11")}, ${ev(u.ben, 50, "2026-10-11")}, ${ev(u.cat, 20, "2026-10-11")}`);
  award("2026-10-18");
  assert.deepEqual(new Set(winners("2026-10-11")), new Set([u.ann.id, u.ben.id]), "both tied players win");
  const [{ shared }] = (await rpc(u.cat, "leaderboard", { scope: "region", wk: "2026-10-11" }))
    .filter((r) => r.user_id === u.ann.id).map((r) => ({ shared: r.rank }));
  const benRank = (await rpc(u.cat, "leaderboard", { scope: "region", wk: "2026-10-11" })).find((r) => r.user_id === u.ben.id).rank;
  assert.equal(shared, benRank, "tied players share a rank");

  // Next week they tie again, but both already won in October: Cat (next) wins.
  sql(`insert into score_events (user_id, game_id, puzzle_id, dir, number, points, week, region) values
    ${ev(u.ann, 70, "2026-10-18")}, ${ev(u.ben, 70, "2026-10-18")}, ${ev(u.cat, 60, "2026-10-18")}`);
  award("2026-10-25");
  assert.deepEqual(winners("2026-10-18"), [u.cat.id]);
  resetPrizeData();
});

test("your week follows your home region: points after its reset start your new week", async () => {
  resetPrizeData();
  // Fresh players. Dan's home is Eastern but he's in California for the weekend;
  // Eve's home is Pacific but she's visiting New York.
  const dan = await signUp("dan");
  const eve = await signUp("eve");
  await setTz(dan, "America/Los_Angeles");
  await setTz(eve, "America/New_York");
  const W = "2026-10-04"; // that week ends Saturday Oct 10 at midnight
  const ev = (who, pts, region) =>
    `('${who.id}', '${game.id}', '${puzzleId}', 'w', ${Math.floor(Math.random() * 1e9)}, ${pts}, '${W}', '${region}')`;
  sql(`insert into score_events (user_id, game_id, puzzle_id, dir, number, points, week, region) values
    ${ev(dan, 30, EAST)}, ${ev(dan, 20, PACIFIC)}, ${ev(eve, 45, PACIFIC)}`);
  const weekAt = (who, local, tz) => sql(`select player_week('${who.id}', '${local}'::timestamp at time zone '${tz}')`);
  const ET = "America/New_York";

  // Saturday 11:30pm Eastern: both still in week W.
  assert.equal(weekAt(dan, "2026-10-10 23:30", ET), W);
  // Midnight Eastern passes (9:30pm Saturday in California, where Dan's phone is):
  // Eastern's week is over, so Dan's points reset into the new week.
  assert.equal(weekAt(dan, "2026-10-11 00:30", ET), "2026-10-11");
  // Eve's phone says Sunday 12:30am, but her home (Pacific) is still on Saturday: same week.
  assert.equal(weekAt(eve, "2026-10-11 00:30", ET), W);
  // Midnight Pacific: Eve's week resets too.
  assert.equal(weekAt(eve, "2026-10-11 03:30", ET), "2026-10-11");

  // When each one's week ends: their home region's Saturday midnight.
  assert.equal(sql(`select player_week_resets_at('${dan.id}', '2026-10-10 20:00'::timestamp at time zone '${ET}') at time zone 'UTC'`), "2026-10-11 04:00:00");
  assert.equal(sql(`select player_week_resets_at('${eve.id}', '2026-10-10 20:00'::timestamp at time zone '${ET}') at time zone 'UTC'`), "2026-10-11 07:00:00");

  // Prizes: Eastern at its midnight with Dan's full 50, Pacific at its own midnight.
  sql(`select award_weekly_prizes('2026-10-11 00:30'::timestamp at time zone '${ET}')`);
  assert.equal(sql(`select user_id || ':' || points from prize_passes where week = '${W}' and region = '${EAST}'`), `${dan.id}:50`);
  assert.equal(sql(`select count(*) from prize_passes where week = '${W}' and region = '${PACIFIC}'`), "0");
  sql(`select award_weekly_prizes('2026-10-11 00:30'::timestamp at time zone 'America/Los_Angeles')`);
  assert.equal(sql(`select user_id || ':' || points from prize_passes where week = '${W}' and region = '${PACIFIC}'`), `${eve.id}:45`);

  // A brand-new player just follows their phone's clock.
  const fay = await signUp("fay");
  assert.equal(sql(`select player_week('${fay.id}', '2026-10-11 00:30'::timestamp at time zone '${ET}')`), "2026-10-11");

  sql("delete from score_events where dir = 'w'");
  resetPrizeData();
});

test("help options cost points: hints -25%, check/clear x0.5, reveal = none", async () => {
  // Two new players share a group game on the 3x3 test puzzle:  C A T / A # E / B E E
  const gus = await signUp("gus");
  const hal = await signUp("hal");
  await rpc(hal, "add_friend_by_code", { code: gus.profile.friend_code });
  const grp = await rpc(gus, "create_group", { group_name: "Help", member_ids: [hal.id] });
  await admin.from("puzzle_words").update({ alt_clues: ["Hint one", "Hint two"] }).in("puzzle_id", [puzzleId, ...lbIds]);
  const g = await rpc(gus, "start_game", { g: grp.id, want_size: 3 });
  assert.ok([puzzleId, ...lbIds].includes(g.puzzle_id));
  const value = async (dir, number) => (await rpc(hal, "word_values", { gm: g.id })).find((w) => w.dir === dir && w.number === number);
  const pointsOf = async (who) =>
    (await who.client.from("score_events").select("dir, number, points").eq("game_id", g.id).order("dir").order("number")).data;
  const put = (who, idx, letter) => who.client.from("game_cells").upsert({ game_id: g.id, idx, letter });

  // Hint: BEE (9 points) -> 75% = 6. Everyone in the group sees the hint.
  assert.equal(await rpc(gus, "get_hint", { gm: g.id, d: "across", num: 3 }), "Hint one");
  assert.equal((await value("across", 3)).points, 6);
  const { data: seen } = await hal.client.from("game_hints").select("clue").eq("game_id", g.id);
  assert.deepEqual(seen.map((h) => h.clue), ["Hint one"]);
  for (const [i, l] of [[6, "B"], [7, "E"], [8, "E"]]) await put(gus, i, l);
  assert.deepEqual(await pointsOf(gus), [], "solved words don't show points until the puzzle is finished");

  // Check: a mistake in CAT (3 points) halves it -> 1.
  await put(hal, 1, "X");
  assert.deepEqual(await rpc(hal, "check_cells", { gm: g.id, cells: [0, 1, 2] }), [1]);
  assert.equal((await value("across", 1)).multiplier, 0.5);
  for (const [i, l] of [[0, "C"], [1, "A"], [2, "T"]]) await put(hal, i, l);

  // Checking a correct word costs nothing.
  assert.equal((await value("down", 2)).multiplier, 1);

  // Clear mistakes removes the wrong letter; with a hint too: 9 x 0.75 x 0.5 = 3.
  await put(hal, 3, "Z");
  assert.deepEqual(await rpc(hal, "check_cells", { gm: g.id, cells: [3], clear: true }), [3]);
  const { data: cleared } = await hal.client.from("game_cells").select("idx").eq("game_id", g.id).eq("idx", 3);
  assert.equal(cleared.length, 0, "the wrong letter was erased");
  await rpc(hal, "get_hint", { gm: g.id, d: "down", num: 1 });
  assert.equal((await value("down", 1)).points, 3);
  await put(hal, 3, "A");

  // Hints run out.
  await rpc(gus, "get_hint", { gm: g.id, d: "down", num: 2 });
  await rpc(gus, "get_hint", { gm: g.id, d: "down", num: 2 });
  await assert.rejects(rpc(gus, "get_hint", { gm: g.id, d: "down", num: 2 }), /no_more_hints/);

  // Reveal: TEE scores nothing. Revealing its middle square finishes the puzzle.
  await rpc(gus, "reveal_cells", { gm: g.id, cells: [5] });
  assert.equal((await value("down", 2)).multiplier, 0);
  // Finished: points settle with each word's help applied.
  assert.deepEqual(await pointsOf(gus), [{ dir: "across", number: 3, points: 6 }]);
  assert.deepEqual(await pointsOf(hal), [{ dir: "across", number: 1, points: 1 }, { dir: "down", number: 1, points: 3 }]);
  assert.equal(await rpc(hal, "my_game_points", { gm: g.id }), 4);
  const all = [...(await pointsOf(gus)), ...(await pointsOf(hal))];
  assert.ok(!all.some((e) => e.dir === "down" && e.number === 2), "revealed word scored nothing");
  const { data: done } = await gus.client.from("games").select("completed_at").eq("id", g.id).single();
  assert.ok(done.completed_at);
  await assert.rejects(rpc(gus, "get_hint", { gm: g.id, d: "across", num: 1 }), /game_finished/);

  // Outsiders can't see a game's help or hints.
  const { data: peek } = await u.cat.client.from("game_hints").select("*").eq("game_id", g.id);
  assert.equal(peek.length, 0);
  await assert.rejects(rpc(u.cat, "get_hint", { gm: g.id, d: "across", num: 1 }), /not_a_player/);
});

test("points stay hidden until the puzzle is finished, so they can't check answers", async () => {
  const ivy = await signUp("ivy");
  await admin.from("subscriptions").insert({ user_id: ivy.id, active_until: new Date(Date.now() + 864e5).toISOString(), source: "web" });
  const g = await rpc(ivy, "start_game", { want_size: 3 });
  const put = (idx, letter) => ivy.client.from("game_cells").upsert({ game_id: g.id, idx, letter });
  const value = async (dir, number) => (await rpc(ivy, "word_values", { gm: g.id })).find((w) => w.dir === dir && w.number === number);

  // Solve CAT correctly: nothing visible changes.
  const before = await value("across", 1);
  for (const [i, l] of [[0, "C"], [1, "A"], [2, "T"]]) await put(i, l);
  const { data: seen } = await ivy.client.from("score_events").select("*").eq("game_id", g.id);
  assert.equal(seen.length, 0, "no points visible yet");
  assert.equal(await rpc(ivy, "my_game_points", { gm: g.id }), 0);
  assert.equal(await rpc(ivy, "my_week_points"), 0, "weekly total doesn't move mid-puzzle");
  assert.ok(!(await rpc(ivy, "leaderboard", { scope: "global" })).some((r) => r.user_id === ivy.id && r.points > 0));
  assert.deepEqual(await value("across", 1), before, "a word's value looks the same solved or not");
  assert.ok(!("scored" in before));

  // A hint costs the same whether the word was right or not (no free check).
  await rpc(ivy, "get_hint", { gm: g.id, d: "across", num: 1 });
  assert.equal((await value("across", 1)).multiplier, 0.75);

  // Revealing squares she already had right changes nothing and costs nothing.
  await rpc(ivy, "reveal_cells", { gm: g.id, cells: [0, 1, 2] });
  const { data: mine } = await ivy.client.from("game_cells").select("revealed").eq("game_id", g.id).in("idx", [0, 1, 2]);
  assert.ok(mine.every((c) => !c.revealed));
  assert.equal((await value("across", 1)).multiplier, 0.75);

  // Finish by revealing the rest: CAT (3 base, one hint) settles at 2; the
  // revealed words score nothing.
  await rpc(ivy, "reveal_cells", { gm: g.id });
  assert.equal(await rpc(ivy, "my_game_points", { gm: g.id }), 2);
  const { data: after } = await ivy.client.from("score_events").select("dir, number, points").eq("game_id", g.id);
  assert.deepEqual(after, [{ dir: "across", number: 1, points: 2 }]);
});

test("unfinished puzzles settle when the player's week ends", () => {
  resetPrizeData();
  // An unsettled solve from two weeks ago (player never finished the puzzle).
  sql(`insert into score_events (user_id, game_id, puzzle_id, dir, number, base_points, points, settled, week, region)
       values ('${u.cat.id}', '${game.id}', '${puzzleId}', 'w', 1, 12, 0, false, week_of(now(), 'America/Los_Angeles') - 14, '${PACIFIC}')`);
  sql("select award_weekly_prizes()");
  assert.equal(sql("select settled::text || ':' || points from score_events where dir = 'w' and number = 1"), "true:12");
  sql("delete from score_events where dir = 'w'");
  resetPrizeData();
});

test("the prize job is scheduled", () => {
  assert.equal(sql("select schedule from cron.job where jobname = 'weekly-prizes'"), "7 * * * *");
});
