// Letter Set: today's game is free and shared per player or group; extra games
// use the daily allowance; words are checked on the server (each tile once);
// the answers stay hidden.
import { test, before } from "node:test";
import assert from "node:assert/strict";
import { createClient } from "@supabase/supabase-js";
import { execSync } from "node:child_process";

const status = JSON.parse(execSync("npx supabase status -o json", { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }));
const sql = (q) => execSync(`psql "${status.DB_URL}" -tA -v ON_ERROR_STOP=1`, { input: q, encoding: "utf8" }).trim();
const run = Date.now().toString(36);
const u = {};
let group;

async function signUp(name) {
  const client = createClient(status.API_URL, status.ANON_KEY, { auth: { persistSession: false } });
  const { data, error } = await client.auth.signUp({ email: `letters-${name}-${run}@example.com`, password: "correct-horse-battery", options: { data: { display_name: `${name}-${run}` } } });
  if (error) throw error;
  return { client, id: data.user.id };
}
const rpc = async (who, fn, args) => {
  const { data, error } = await u[who].client.rpc(fn, args);
  if (error) throw new Error(`${fn}: ${error.message}`);
  return data;
};
const rpcError = async (who, fn, args) => {
  const { error } = await u[who].client.rpc(fn, args);
  return error?.message ?? "";
};
const answers = (gameId) => {
  const [words, bonus] = sql(`select array_to_string(a.words, ','), array_to_string(a.bonus, ',')
    from letter_games g join letter_answers a on a.puzzle_id = g.puzzle_id where g.id = '${gameId}'`).split("|");
  return { words: words.split(","), bonus: bonus ? bonus.split(",") : [] };
};

const permutations = (s) => (s.length <= 1 ? [s] : [...s].flatMap((c, i) => permutations(s.slice(0, i) + s.slice(i + 1)).map((r) => c + r)));

before(async () => {
  for (const n of ["ann", "bo", "cy"]) u[n] = await signUp(n);
  group = await rpc("ann", "create_group", { group_name: `Letters ${run}` });
  sql(`insert into group_members (group_id, user_id) values ('${group.id}', '${u.bo.id}')`);
});

test("today's Letter Set is free, and the same game comes back", async () => {
  const before = (await rpc("ann", "my_allowance")).free_used_today;
  const g1 = await rpc("ann", "start_letter_game", { g: null, daily: true });
  const g2 = await rpc("ann", "start_letter_game", { g: null, daily: true });
  assert.equal(g1.id, g2.id);
  assert.equal(g1.paid_with, "daily");
  assert.equal((await rpc("ann", "my_allowance")).free_used_today, before, "didn't use a free start");
  const today = await rpc("ann", "my_letter_today");
  assert.equal(today.game_id, g1.id);
  assert.equal(today.found, 0);
  // A group's daily is its own shared game, with the same letters.
  const gg = await rpc("bo", "start_letter_game", { g: group.id, daily: true });
  assert.notEqual(gg.id, g1.id);
  // Groups get the day's group puzzle (the solo one on days without one).
  const groupPz = sql(`select coalesce((select id from letter_puzzles where group_daily_on = '${gg.daily}'), (select id from letter_puzzles where daily_on = '${gg.daily}'))`);
  assert.equal(gg.puzzle_id, groupPz);
  assert.equal((await rpc("ann", "start_letter_game", { g: group.id, daily: true })).id, gg.id, "one per group per day");
});

test("the answers can't be read, only the letters and counts", async () => {
  const { data } = await u.ann.client.from("letter_answers").select("*").limit(5);
  assert.deepEqual(data, []);
  const { data: puzzles } = await u.ann.client.from("letter_puzzles").select("letters, counts").limit(1);
  assert.equal(puzzles.length, 1);
  const g = await rpc("ann", "start_letter_game", { g: null, daily: true });
  const state = await rpc("ann", "letter_game_state", { gm: g.id });
  assert.equal(state.letters.length, 7);
  assert.equal(Object.values(state.counts).reduce((a, b) => a + b, 0), state.total_words);
  assert.equal(state.words, undefined);
});

test("words are checked: found, already found (by whom), too short, wrong letters, not a word, bonus", async () => {
  const g = await rpc("bo", "start_letter_game", { g: group.id, daily: true });
  const { words, bonus } = answers(g.id);
  const state = await rpc("bo", "letter_game_state", { gm: g.id });
  const letters = state.letters;
  const first = await rpc("bo", "letter_submit", { gm: g.id, w: words[0].toLowerCase() });
  assert.equal(first.result, "found");
  assert.equal(first.word, words[0]);
  assert.equal(first.points, words[0].length - 3 + (new Set(words[0]).size === 7 ? 3 : 0));
  const again = await rpc("ann", "letter_submit", { gm: g.id, w: words[0] });
  assert.equal(again.result, "already");
  assert.equal(again.by, u.bo.id, "says who found it");
  assert.equal((await rpc("ann", "letter_submit", { gm: g.id, w: letters.slice(0, 3) })).result, "too_short");
  const outside = "ABCDEFGHIJKLMNOPQRSTUVWXYZ".split("").find((c) => !letters.includes(c));
  assert.equal((await rpc("ann", "letter_submit", { gm: g.id, w: letters.slice(0, 3) + outside })).result, "bad_letters");
  assert.equal((await rpc("ann", "letter_submit", { gm: g.id, w: letters[0].repeat(4) })).result, "bad_letters", "each tile once");
  // A real answer with a letter doubled is refused too.
  const doubled = words[0] + words[0][0];
  assert.equal((await rpc("ann", "letter_submit", { gm: g.id, w: doubled.slice(0, 7) })).result, "bad_letters");
  const junk = permutations(letters.slice(0, 5)).find((w) => !words.includes(w) && !bonus.includes(w));
  assert.equal((await rpc("ann", "letter_submit", { gm: g.id, w: junk })).result, "not_a_word");
  if (bonus.length) {
    const b = await rpc("ann", "letter_submit", { gm: g.id, w: bonus[0] });
    assert.equal(b.result, "bonus");
  }
  const after = await rpc("ann", "letter_game_state", { gm: g.id });
  const mine = after.finds.find((f) => f.word === words[0]);
  assert.equal(mine.user_id, u.bo.id);
  assert.ok(after.players.some((p) => p.id === u.ann.id) && after.players.some((p) => p.id === u.bo.id));
});

test("someone outside the group can't see or play it", async () => {
  const g = await rpc("bo", "start_letter_game", { g: group.id, daily: true });
  assert.match(await rpcError("cy", "letter_game_state", { gm: g.id }), /not_allowed/);
  assert.match(await rpcError("cy", "letter_submit", { gm: g.id, w: "ABCD" }), /not_allowed/);
  assert.match(await rpcError("cy", "start_letter_game", { g: group.id, daily: true }), /not_a_member/);
  const { data } = await u.cy.client.from("letter_finds").select("*").eq("game_id", g.id);
  assert.deepEqual(data, []);
});

test("finding every required word finishes the game", async () => {
  const g = await rpc("cy", "start_letter_game", { g: null, daily: true });
  const { words } = answers(g.id);
  for (const w of words.slice(0, -1)) assert.equal((await rpc("cy", "letter_submit", { gm: g.id, w })).result, "found");
  assert.equal((await rpc("cy", "letter_game_state", { gm: g.id })).completed_at, null);
  await rpc("cy", "letter_submit", { gm: g.id, w: words.at(-1) });
  const state = await rpc("cy", "letter_game_state", { gm: g.id });
  assert.ok(state.completed_at, "finished");
  assert.equal((await rpc("cy", "letter_submit", { gm: g.id, w: words[0] })).result, "finished");
  assert.ok((await rpc("cy", "my_letter_today")).completed_at);
});

test("extra Letter Sets use the daily allowance, shared with crosswords", async () => {
  const free = (await rpc("cy", "my_allowance")).free_per_day;
  const seen = new Set([(await rpc("cy", "start_letter_game", { g: null, daily: true })).puzzle_id]);
  for (let i = 0; i < free; i++) {
    const g = await rpc("cy", "start_letter_game", { g: null, daily: false });
    assert.equal(g.paid_with, "free");
    assert.ok(!seen.has(g.puzzle_id), "a puzzle not played before");
    seen.add(g.puzzle_id);
    assert.ok(!sql(`select daily_on >= current_date from letter_puzzles where id = '${g.puzzle_id}'`).startsWith("t"), "not a coming daily");
  }
  assert.equal((await rpc("cy", "my_allowance")).free_used_today, free);
  assert.match(await rpcError("cy", "start_letter_game", { g: null, daily: false }), /daily_limit_reached/);
  assert.match(await rpcError("cy", "start_game", { g: null }), /daily_limit_reached/, "crosswords share the limit");
  // A credit pays for one more.
  sql(`insert into puzzle_credits (user_id, balance) values ('${u.cy.id}', 1) on conflict (user_id) do update set balance = 1`);
  assert.equal((await rpc("cy", "start_letter_game", { g: null, daily: false })).paid_with, "credit");
  assert.equal(sql(`select balance from puzzle_credits where user_id = '${u.cy.id}'`), "0");
});

test("my_letter_games lists my solo and group games", async () => {
  const mine = await rpc("ann", "my_letter_games", { g: null, max_rows: 20 });
  assert.ok(mine.some((r) => r.group_id === null));
  assert.ok(mine.some((r) => r.group_id === group.id && r.group_name === group.name));
  const inGroup = await rpc("ann", "my_letter_games", { g: group.id, max_rows: 20 });
  assert.ok(inGroup.every((r) => r.group_id === group.id));
});

test("slots list each length's words A to Z: found ones filled in, the rest blank", async () => {
  const g = await rpc("bo", "start_letter_game", { g: group.id, daily: true });
  const { words } = answers(g.id);
  const state = await rpc("bo", "letter_game_state", { gm: g.id });
  const found = new Set(state.finds.filter((f) => !f.bonus).map((f) => f.word));
  for (const [len, slots] of Object.entries(state.slots)) {
    const expected = words.filter((w) => w.length === Number(len)).sort();
    assert.equal(slots.length, state.counts[len], `${len}-letter slot count`);
    assert.deepEqual(slots, expected.map((w) => (found.has(w) ? w : null)), "in A-to-Z order, only found words shown");
  }
});

test("streak: a day counts at 10 words of your own, solo or in a group; gaps reset it", async () => {
  const dee = await signUp("dee");
  u.dee = dee;
  const g2 = await rpc("ann", "create_group", { group_name: `Streaks ${run}` });
  sql(`insert into group_members (group_id, user_id) values ('${g2.id}', '${dee.id}')`);
  let t = await rpc("dee", "my_letter_today");
  assert.equal(t.streak, 0);
  assert.equal(t.goal, 10);
  // 6 words solo + 3 in a group: 9, not enough.
  const solo = await rpc("dee", "start_letter_game", { g: null, daily: true });
  const grp = await rpc("dee", "start_letter_game", { g: g2.id, daily: true });
  const words = answers(solo.id).words;
  for (const w of words.slice(0, 6)) await rpc("dee", "letter_submit", { gm: solo.id, w });
  for (const w of words.slice(6, 9)) await rpc("dee", "letter_submit", { gm: grp.id, w });
  // Someone else's finds don't count for dee.
  for (const w of words.slice(9, 12)) await rpc("ann", "letter_submit", { gm: grp.id, w });
  t = await rpc("dee", "my_letter_today");
  assert.equal(t.my_words_today, 9);
  assert.equal(t.streak, 0);
  await rpc("dee", "letter_submit", { gm: grp.id, w: words[12] });
  t = await rpc("dee", "my_letter_today");
  assert.equal(t.my_words_today, 10);
  assert.equal(t.streak, 1, "today counts");
  // Yesterday and the day before counted too: 3 in a row. A gap before that doesn't add.
  const fake = (daysAgo) => {
    const gid = sql(`insert into letter_games (puzzle_id, started_by, paid_with, daily)
      values ((select id from letter_puzzles where daily_on is null order by id offset ${daysAgo} limit 1), '${dee.id}', 'daily', my_today_for('${dee.id}') - ${daysAgo}) returning id`).split("\n")[0];
    sql(`insert into letter_finds (game_id, word, user_id, points)
      select '${gid}', w, '${dee.id}', 1 from unnest((select words[1:10] from letter_answers a join letter_games g on g.puzzle_id = a.puzzle_id where g.id = '${gid}')) w`);
  };
  sql(`create or replace function my_today_for(u uuid) returns date language sql as $$ select (now() at time zone coalesce((select time_zone from profiles where id = u), 'UTC'))::date $$`);
  fake(1); fake(2); fake(4);
  t = await rpc("dee", "my_letter_today");
  assert.equal(t.streak, 3);
  assert.equal(t.best_streak, 3);
  sql(`drop function my_today_for(uuid)`);
});

test("plurals and other forms are answers (CENTS, -ED, -ING), and names aren't", async () => {
  const has = (w) => sql(`select count(*) from letter_answers where '${w}' = any (words)`) !== "0";
  assert.ok(has("CENTS"), "CENTS is a required answer somewhere");
  assert.ok(sql(`select count(*) from letter_answers a, unnest(a.words) w where w like '%S'`) !== "0", "plurals");
  assert.ok(sql(`select count(*) from letter_answers a, unnest(a.words) w where w like '%ED'`) !== "0", "-ed forms");
  assert.ok(sql(`select count(*) from letter_answers a, unnest(a.words) w where w like '%ING'`) !== "0", "-ing forms");
  for (const name of ["ANNA", "RAND", "OLIVER", "CONGO"]) assert.ok(!has(name), `${name} isn't an answer`);
  assert.equal(sql(`select max(length(w)) from letter_answers a, unnest(a.words) w`), "7", "7 letters at most");
});

test("hints: each tap shows one more letter, shared with the group, never the whole word", async () => {
  const g = await rpc("bo", "start_letter_game", { g: group.id, daily: true });
  const before = await rpc("bo", "letter_game_state", { gm: g.id });
  // The first unfound 5-letter slot (or 4-letter if no 5s).
  const len = before.slots["5"] ? 5 : 4;
  const idx = before.slots[len].findIndex((w) => w === null);
  const word = answers(g.id).words.filter((w) => w.length === len).sort()[idx];
  const r = await rpc("bo", "letter_hint", { gm: g.id, len, idx });
  assert.equal(r.result, "shown");
  assert.equal(r.letters, word[0], "first tap: first letter");
  const after = await rpc("ann", "letter_game_state", { gm: g.id });
  assert.equal(after.firsts[len][idx], word[0], "ann sees bo's hint");
  assert.equal(after.slots[len][idx], null, "the word stays hidden");
  assert.equal(after.firsts[len].filter(Boolean).length, 1);
  assert.equal(after.firsts[len][idx].length, 1);
  assert.match(await rpcError("cy", "letter_hint", { gm: g.id, len, idx }), /not_allowed/);
  // More taps, more letters (anyone in the group), stopping one short of the word.
  assert.equal((await rpc("ann", "letter_hint", { gm: g.id, len, idx })).letters, word.slice(0, 2));
  for (let k = 0; k < len + 2; k++) await rpc("bo", "letter_hint", { gm: g.id, len, idx });
  const capped = await rpc("bo", "letter_game_state", { gm: g.id });
  assert.equal(capped.firsts[len][idx], word.slice(0, len - 1), "never the whole word");
  // Found words can't be hinted, and a found hinted word shows as found.
  await rpc("ann", "letter_submit", { gm: g.id, w: word });
  assert.equal((await rpc("bo", "letter_hint", { gm: g.id, len, idx })).result, "already_found");
  const done = await rpc("bo", "letter_game_state", { gm: g.id });
  assert.equal(done.slots[len][idx], word);
  assert.equal(done.firsts[len][idx], null);
});

test("words with an apostrophe count, typed without it; odd forms are only bonus", async () => {
  // A puzzle whose tiles spell DONT: DONT is a required answer there, and it can be found.
  const pz = sql(`select p.id from letter_puzzles p join letter_answers a on a.puzzle_id = p.id where 'DONT' = any (a.words) limit 1`);
  assert.ok(pz, "some puzzle has DONT");
  const gid = sql(`insert into letter_games (puzzle_id, started_by, paid_with) values ('${pz}', '${u.cy.id}', 'free') returning id`).split("\n")[0];
  assert.equal((await rpc("cy", "letter_submit", { gm: gid, w: "dont" })).result, "found");
  assert.equal(sql(`select count(*) from letter_answers where 'MENS' = any (words)`) !== "0", true, "MENS counts");
  for (const junk of ["OLDS", "METS", "LEDS"]) assert.equal(sql(`select count(*) from letter_answers where '${junk}' = any (words)`), "0", `${junk} isn't required`);
  assert.equal(sql(`select count(*) from letter_puzzles p join letter_answers a on a.puzzle_id = p.id where p.total_words <> cardinality(a.words)`), "0", "totals match");
});

test("solo dailies are the smaller puzzles, group dailies the bigger ones", async () => {
  const sizes = sql(`select max(p.total_words) filter (where p.daily_on >= '2027-01-03'), min(p.total_words) filter (where p.group_daily_on is not null),
                            count(*) filter (where p.daily_on >= '2027-01-03'), count(*) filter (where p.group_daily_on is not null)
                     from letter_puzzles p`).split("|").map(Number);
  assert.ok(sizes[0] < sizes[1], `largest solo daily (${sizes[0]}) is smaller than the smallest group daily (${sizes[1]})`);
  assert.ok(sizes[2] >= 300 && sizes[3] >= 300, "most of a year of each");
  // On a day with both, a group gets a different, bigger puzzle than a solo player.
  const [solo, grp] = sql(`select (select total_words from letter_puzzles where daily_on = '2027-03-01'), (select total_words from letter_puzzles where group_daily_on = '2027-03-01')`).split("|").map(Number);
  assert.ok(grp > solo);
  // An extra Letter Set is never an upcoming group daily.
  const g = await rpc("ann", "start_letter_game", { g: group.id, daily: false });
  assert.equal(sql(`select count(*) from letter_puzzles where id = '${g.puzzle_id}' and (group_daily_on >= current_date or daily_on >= current_date)`), "0");
});
