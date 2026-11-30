// Puzzle stock: every level keeps enough puzzles the busiest player hasn't
// seen; the worker queues more when it drops, and makes players' requests first.
// (Run with the puzzle worker stopped: it takes requests off the queue.)
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { createClient } from "@supabase/supabase-js";
import { execSync } from "node:child_process";

const status = JSON.parse(execSync("npx supabase status -o json", { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }));
const service = createClient(status.API_URL, status.SERVICE_ROLE_KEY, { auth: { persistSession: false } });
const DB = "postgresql://postgres:postgres@127.0.0.1:54322/postgres";
const sql = (q) => execSync(`psql "${DB}" -qtA -v ON_ERROR_STOP=1`, { input: q, encoding: "utf8" }).trim();
const stock = async () => {
  const { data, error } = await service.rpc("puzzle_stock");
  if (error) throw error;
  return Object.fromEntries(data.map((s) => [s.level, s]));
};
const before = sql(`select max(id) from puzzle_requests`) || "0";
const config = sql(`select string_agg(key || '=' || value, ',') from app_config where key in ('pool_min_unseen', 'pool_min_unseen_expert', 'pool_max_queued')`);

after(() => {
  sql(`delete from puzzle_requests where id > ${before}`);
  for (const kv of config.split(",")) {
    const [k, v] = kv.split("=");
    sql(`update app_config set value = '${v}' where key = '${k}'`);
  }
});

test("levels below the target get stock requests, a few at a time, without repeating", async () => {
  const s0 = await stock();
  const target = Math.max(...Object.values(s0).map((s) => s.unseen_for_busiest)) + 3;
  sql(`update app_config set value = '${target}' where key in ('pool_min_unseen', 'pool_min_unseen_expert'); update app_config set value = '2' where key = 'pool_max_queued'`);
  const { data: added, error } = await service.rpc("stock_puzzle_requests");
  assert.equal(error, null);
  const s1 = await stock();
  for (const level of ["easy", "medium", "hard", "expert"]) {
    const want = Math.max(s0[level].queued, Math.min(target - s0[level].unseen_for_busiest, 2));
    assert.equal(s1[level].queued, want, level);
  }
  assert.ok(added > 0);
  // Already queued: calling again adds nothing.
  assert.equal((await service.rpc("stock_puzzle_requests")).data, 0);
  // Stock requests are the worker's business: players can't see or start them.
  const player = createClient(status.API_URL, status.ANON_KEY, { auth: { persistSession: false } });
  await player.auth.signUp({ email: `stock-${Date.now()}@example.com`, password: "correct-horse-battery" });
  assert.deepEqual((await player.from("puzzle_requests").select("id").eq("reason", "stock")).data, []);
  assert.match((await player.rpc("stock_puzzle_requests")).error?.message ?? "", /permission denied/);
});

test("players' requests are made before stock", async () => {
  const userId = sql(`select id from profiles limit 1`);
  sql(`insert into puzzle_requests (requested_by, size, level, reason) values (null, 15, 'easy', 'stock')`);
  const mine = sql(`insert into puzzle_requests (requested_by, size, level) values ('${userId}', 15, 'hard') returning id`);
  // Anything older already waiting is put on hold for this check.
  sql(`update puzzle_requests set status = 'failed' where status = 'pending' and id <= ${before}`);
  const { data } = await service.rpc("claim_puzzle_request");
  assert.equal(String(data.id), mine);
  assert.equal(data.reason, "player");
});
