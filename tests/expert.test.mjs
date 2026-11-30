// Expert level: 21x21 puzzles, always expert, in the picker, starting, requests, stock and downloads.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createClient } from "@supabase/supabase-js";
import { execSync } from "node:child_process";

const status = JSON.parse(execSync("npx supabase status -o json", { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }));
const admin = createClient(status.API_URL, status.SERVICE_ROLE_KEY, { auth: { persistSession: false } });
const sql = (q) => execSync(`psql "${status.DB_URL}" -tA -v ON_ERROR_STOP=1`, { input: q, encoding: "utf8" }).trim();
const run = Date.now().toString(36);
let user;
const ids = [];

async function rpc(fn, args) {
  const { data, error } = await user.client.rpc(fn, args);
  if (error) throw new Error(error.message);
  return data;
}

before(async () => {
  const client = createClient(status.API_URL, status.ANON_KEY, { auth: { persistSession: false } });
  const { data, error } = await client.auth.signUp({ email: `expert-${run}@example.com`, password: "correct-horse-battery", options: { data: { display_name: `ex-${run}` } } });
  if (error) throw error;
  user = { client, id: data.user.id };
  await admin.from("subscriptions").insert({ user_id: user.id, active_until: new Date(Date.now() + 864e5).toISOString(), source: "web" });
  // Two 21x21s; scores 4 and 9: both expert, whatever the score.
  const grid = Array.from({ length: 21 }, () => Array(21).fill(0));
  for (const score of [4, 9]) {
    const { data: pz } = await admin.from("puzzles")
      .insert({ title: `Expert ${run} ${score}`, size: 21, difficulty: "expert", difficulty_score: score, grid, clues: { across: [], down: [] } })
      .select().single();
    ids.push(pz.id);
    await admin.from("puzzle_solutions").insert({ puzzle_id: pz.id, solution: "A".repeat(441) });
  }
});

after(() => sql(`update puzzles set published = false where id in (${ids.map((i) => `'${i}'`).join(",")})`));

test("every 21x21 is expert, whatever its 1-10 score", () => {
  assert.equal(sql("select level_of(21, 4)"), "expert");
  assert.equal(sql("select level_of(15, 9)"), "hard");
  assert.equal(sql("select level_of(15, 2)"), "easy");
});

test("the picker offers an expert puzzle alongside the 15x15 levels", async () => {
  const choices = await rpc("puzzle_choices", { g: null, want_size: 15, skip: [] });
  const expert = choices.find((c) => c.level === "expert");
  assert.ok(expert, "an expert card");
  assert.equal(expert.size, 21);
  assert.ok(expert.minutes >= 40, "a 21x21 takes a while");
  // A smaller picker (say 5x5) doesn't offer expert.
  const small = await rpc("puzzle_choices", { g: null, want_size: 5, skip: [] });
  assert.ok(!small.some((c) => c.level === "expert"));
});

test("starting an expert puzzle always means 21x21", async () => {
  const game = await rpc("start_game", { want_difficulty: "expert", want_size: 15 });
  const { data: p } = await admin.from("puzzles").select("size").eq("id", game.puzzle_id).single();
  assert.equal(p.size, 21);
});

test("asking for a new expert puzzle queues a 21x21", async () => {
  const r = await rpc("request_puzzle", { g: null, want_size: 15, want_level: "expert" });
  assert.equal(r.size, 21);
  assert.equal(r.level, "expert");
  const open = await rpc("my_open_puzzle_requests", { g: null, want_size: 15 });
  assert.ok(open.some((x) => x.id === r.id), "shown in the normal picker");
  await admin.from("puzzle_requests").delete().eq("id", r.id);
});

test("stock is kept per level, expert at 21x21 with its own target", async () => {
  const stock = JSON.parse(sql("select json_agg(s) from puzzle_stock() s"));
  assert.deepEqual(stock.map((s) => s.level), ["easy", "medium", "hard", "expert"]);
  assert.equal(sql("select stock_target('expert')"), "10");
  assert.equal(sql("select level_size('expert')"), "21");
});

test("offline downloads include expert puzzles", async () => {
  const pack = await rpc("offline_pack", { have: [], per_level: 5 });
  assert.ok(pack.puzzles.some((p) => p.size === 21), "a 21x21 to take on the plane");
});
