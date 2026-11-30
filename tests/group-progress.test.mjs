// Groups tab: each group's puzzle in progress and how full it is.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createClient } from "@supabase/supabase-js";
import { execSync } from "node:child_process";

const status = JSON.parse(execSync("npx supabase status -o json", { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }));
const admin = createClient(status.API_URL, status.SERVICE_ROLE_KEY, { auth: { persistSession: false } });
const run = Date.now().toString(36);

async function account(name) {
  const client = createClient(status.API_URL, status.ANON_KEY, { auth: { persistSession: false } });
  const { data, error } = await client.auth.signUp({ email: `gp-${name}-${run}@example.com`, password: "correct-horse-battery", options: { data: { display_name: name } } });
  if (error) throw error;
  const { data: profile } = await client.from("profiles").select("*").eq("id", data.user.id).single();
  await admin.from("subscriptions").insert({ user_id: data.user.id, active_until: new Date(Date.now() + 864e5).toISOString(), source: "web" });
  return { client, id: data.user.id, profile };
}

test("each of my groups shows its latest unfinished puzzle and how much is filled", async () => {
  const kim = await account("kim"), lee = await account("lee"), out = await account("out");
  await lee.client.rpc("add_friend_by_code", { code: kim.profile.friend_code });
  const { data: grp } = await kim.client.rpc("create_group", { group_name: "Progress", member_ids: [lee.id] });
  const { data: game, error } = await kim.client.rpc("start_game", { g: grp.id, want_size: 15 });
  if (error) throw error;
  // Two open squares (the first squares of some puzzles are black).
  const { data: sol } = await admin.from("puzzle_solutions").select("solution").eq("puzzle_id", game.puzzle_id).single();
  const open = [...sol.solution].map((ch, i) => (ch === "#" ? -1 : i)).filter((i) => i >= 0).slice(0, 2);
  for (const i of open) await lee.client.from("game_cells").upsert({ game_id: game.id, idx: i, letter: "A" });

  const { data: mine } = await kim.client.rpc("my_group_progress");
  const row = mine.find((r) => r.group_id === grp.id);
  assert.equal(row.game_id, game.id);
  assert.equal(row.filled, 2);
  assert.ok(row.squares > 100, "a 15x15 has well over 100 squares");
  // Only for members.
  const { data: theirs } = await out.client.rpc("my_group_progress");
  assert.ok(!theirs.some((r) => r.group_id === grp.id));
  // A finished puzzle no longer shows.
  await admin.from("games").update({ completed_at: new Date().toISOString() }).eq("id", game.id);
  const { data: after } = await kim.client.rpc("my_group_progress");
  assert.ok(!after.some((r) => r.group_id === grp.id));
});
