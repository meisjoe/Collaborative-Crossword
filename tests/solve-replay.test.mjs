// Solve replay: the keystroke log of a finished puzzle, for the people who
// played it; and the playback timeline that squeezes out long pauses.
import { test, before } from "node:test";
import assert from "node:assert/strict";
import { createClient } from "@supabase/supabase-js";
import { execSync } from "node:child_process";
import { readFileSync } from "node:fs";
import ts from "../app/node_modules/typescript/lib/typescript.js";

const status = JSON.parse(execSync("npx supabase status -o json", { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }));
const sql = (q) => execSync(`psql "${status.DB_URL}" -tA -v ON_ERROR_STOP=1`, { input: q, encoding: "utf8" }).trim();
const run = Date.now().toString(36);
const u = {};
let group, game, sol;

// The app's timeline code, compiled on the fly.
const src = ts.transpileModule(readFileSync(new URL("../app/lib/replay.ts", import.meta.url), "utf8"), { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 } }).outputText;
const { timeline, lettersBy, hadBreaks } = await import(`data:text/javascript;base64,${Buffer.from(src).toString("base64")}`);

async function signUp(name) {
  const client = createClient(status.API_URL, status.ANON_KEY, { auth: { persistSession: false } });
  const { data, error } = await client.auth.signUp({ email: `watch-${name}-${run}@example.com`, password: "correct-horse-battery", options: { data: { display_name: `${name} ${run}` } } });
  if (error) throw error;
  return { client, id: data.user.id };
}

before(async () => {
  for (const n of ["ana", "ben", "cal"]) u[n] = await signUp(n);
  const { data: g, error } = await u.ana.client.rpc("create_group", { group_name: `Watchers ${run}` });
  assert.equal(error, null, error?.message);
  group = g;
  sql(`insert into group_members (group_id, user_id) values ('${group.id}', '${u.ben.id}')`);
  game = (await u.ana.client.rpc("start_game", { g: group.id, want_difficulty: "easy" })).data;
  sol = sql(`select solution from puzzle_solutions where puzzle_id = '${game.puzzle_id}'`);
});

test("not available until the puzzle is finished", async () => {
  // Ana types a wrong letter, then fixes it; Ben fills the rest.
  const open = [...sol].map((ch, i) => (ch === "#" ? null : i)).filter((i) => i !== null);
  const wrong = sol[open[0]] === "Z" ? "Y" : "Z";
  assert.equal((await u.ana.client.from("game_cells").insert({ game_id: game.id, idx: open[0], letter: wrong })).error, null);
  assert.match((await u.ana.client.rpc("game_replay", { gm: game.id })).error?.message ?? "", /not_finished/);
  assert.equal((await u.ana.client.from("game_cells").update({ letter: sol[open[0]] }).eq("game_id", game.id).eq("idx", open[0])).error, null);
  const rest = open.slice(1).map((idx) => ({ game_id: game.id, idx, letter: sol[idx] }));
  assert.equal((await u.ben.client.from("game_cells").insert(rest)).error, null);
  assert.equal(sql(`select completed_at is not null from games where id = '${game.id}'`), "t");
});

test("members get every change in order, with names and colors", async () => {
  const { data, error } = await u.ben.client.rpc("game_replay", { gm: game.id });
  assert.equal(error, null);
  assert.equal(data.game_id, game.id);
  assert.equal(data.puzzle.id, game.puzzle_id);
  assert.ok(!("solution" in data.puzzle), "no answer key");
  assert.deepEqual(data.players.map((p) => p.id), [u.ana.id, u.ben.id], "in order of first letter");
  assert.ok(data.players.every((p) => p.color), "group colors");
  const squares = [...sol].filter((c) => c !== "#").length;
  assert.equal(data.entries.length, squares + 1, "includes the fix");
  assert.equal(data.entries[0][0], u.ana.id);
  const ms = data.entries.map((e) => e[4]);
  assert.deepEqual(ms, [...ms].sort((x, y) => x - y), "in time order");
  // Played back, the grid ends up solved, and Ben typed all but one letter.
  const steps = timeline(data.entries);
  const grid = {};
  for (const s of steps) grid[s.idx] = s.letter;
  assert.ok(Object.entries(grid).every(([i, l]) => sol[i] === l));
  assert.deepEqual(lettersBy(steps), { [u.ana.id]: 1, [u.ben.id]: squares - 1 });
});

test("people outside the group can't watch", async () => {
  assert.match((await u.cal.client.rpc("game_replay", { gm: game.id })).error?.message ?? "", /not_found/);
});

test("timeline: long pauses squeezed, fitted into 20 seconds, order kept", () => {
  const e = (ms, idx = 0) => ["u", idx, "A", false, ms];
  // 3 letters a second apart, then a 10-minute break, then one more.
  const s = timeline([e(0), e(1000, 1), e(2000, 2), e(602000, 3)], 20000, 12, 0);
  assert.deepEqual(s.map((x) => x.at), [0, 1000, 2000, 3500], "the break becomes 1.5 s");
  assert.equal(s[3].realMs, 602000, "the real time is kept");
  assert.equal(s[3].activeMs, 2000 + 120000, "the solve clock counts the break as 2 minutes at most");
  assert.ok(hadBreaks(s), "the break is noticed");
  // Three days away between sessions doesn't show up on the clock.
  const days = timeline([e(0), e(5000, 1), e(3 * 86400000, 2), e(3 * 86400000 + 4000, 3)]);
  assert.equal(days[3].activeMs, 5000 + 120000 + 4000);
  assert.ok(!hadBreaks(timeline([e(0), e(60000, 1), e(119000, 2)])), "a minute of thinking isn't a break");
  const many = Array.from({ length: 2000 }, (_, i) => e(i * 3000, i));
  const long = timeline(many);
  assert.ok(long[long.length - 1].at <= 20000 + 1, "fits in 20 s");
  assert.ok(long.every((x, i) => i === 0 || x.at > long[i - 1].at), "always moves forward");
  assert.deepEqual(timeline([]), []);
  const quick = timeline([e(0), e(100, 1), e(200, 2)]);
  assert.equal(Math.round(quick[2].at), 6000, "a 0.2 s burst plays over 6 s");
});
