// Backend tests: run against the local Supabase stack through the real API,
// as real signed-in users, so row-level security is exercised.
//
//   npx supabase start        (once)
//   npm test

import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createClient } from "@supabase/supabase-js";
import { execSync } from "node:child_process";

const status = JSON.parse(execSync("npx supabase status -o json", { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }));
const URL = status.API_URL;
const ANON = status.ANON_KEY;
const SERVICE = status.SERVICE_ROLE_KEY;
const admin = createClient(URL, SERVICE, { auth: { persistSession: false } });

const run = Date.now().toString(36);
const users = {};

async function signUp(name) {
  const client = createClient(URL, ANON, { auth: { persistSession: false } });
  const { data, error } = await client.auth.signUp({
    email: `${name}-${run}@example.com`,
    password: "correct-horse-battery",
    options: { data: { display_name: name } },
  });
  if (error) throw error;
  const { data: profile } = await client.from("profiles").select("*").eq("id", data.user.id).single();
  return { client, id: data.user.id, profile };
}

/** Call an RPC and return data, or throw with the database error message. */
async function rpc(user, fn, args) {
  const { data, error } = await user.client.rpc(fn, args);
  if (error) throw new Error(error.message);
  return data;
}
async function rpcFails(user, fn, args, message) {
  const { error } = await user.client.rpc(fn, args);
  assert.ok(error, `${fn} should have failed`);
  assert.match(error.message, new RegExp(message));
}

// A 3x3 puzzle with the centre square black:  CAT / A#E / BEE ... keep it tiny.
const SOLUTION = "CAT" + "A#E" + "BEE";
let puzzleId;
const spares = [];
let bobSoloPuzzle;

before(async () => {
  for (const n of ["alice", "bob", "carol", "dave"]) users[n] = await signUp(n);
  const { data: pz, error } = await admin
    .from("puzzles")
    .insert({
      title: `Test ${run}`,
      size: 3,
      difficulty: "easy",
      grid: [[1, 0, 2], [0, "#", 0], [3, 0, 0]],
      clues: { across: [], down: [] },
    })
    .select()
    .single();
  if (error) throw error;
  puzzleId = pz.id;
  await admin.from("puzzle_solutions").insert({ puzzle_id: pz.id, solution: SOLUTION });
  // Only this puzzle should be picked in these tests.
  await admin.from("puzzles").update({ published: false }).neq("id", pz.id).eq("size", 3);
  // Spare copies for later tests: a puzzle is never offered to someone who's seen it.
  for (let i = 0; i < 10; i++) {
    const { data: copy } = await admin
      .from("puzzles")
      .insert({ title: `Test ${run} copy ${i}`, size: 3, difficulty: "easy", published: false, grid: [[1, 0, 2], [0, "#", 0], [3, 0, 0]], clues: { across: [], down: [] } })
      .select()
      .single();
    await admin.from("puzzle_solutions").insert({ puzzle_id: copy.id, solution: SOLUTION });
    spares.push(copy.id);
  }
});

test("sign-up creates a profile with a friend code", () => {
  const p = users.alice.profile;
  assert.equal(p.display_name, "alice");
  assert.match(p.friend_code, /^[A-Z2-9]{8}$/);
});

test("friend links", async () => {
  const { alice, bob, carol } = users;
  const added = await rpc(bob, "add_friend_by_code", { code: alice.profile.friend_code.toLowerCase() });
  assert.equal(added.id, alice.id);
  await rpcFails(bob, "add_friend_by_code", { code: bob.profile.friend_code }, "cannot_friend_self");
  await rpcFails(bob, "add_friend_by_code", { code: "NOPE1234" }, "friend_code_not_found");
  const { data: mine } = await alice.client.from("friendships").select("*");
  assert.equal(mine.length, 1);
  const { data: carols } = await carol.client.from("friendships").select("*");
  assert.equal(carols.length, 0, "others' friendships are private");
});

let group;
test("groups: create from friends, invite link, privacy", async () => {
  const { alice, bob, carol, dave } = users;
  await rpcFails(alice, "create_group", { group_name: "Nope", member_ids: [carol.id] }, "not_friends");
  group = await rpc(alice, "create_group", { group_name: "Sunday Solvers", member_ids: [bob.id] });
  assert.equal(group.owner_id, alice.id);

  const { data: seen } = await carol.client.from("groups").select("*").eq("id", group.id);
  assert.equal(seen.length, 0, "non-members can't see the group");

  await rpcFails(bob, "create_group_invite", { g: group.id }, "not_group_owner");
  const code = await rpc(alice, "create_group_invite", { g: group.id });
  await rpc(carol, "join_group", { code });
  const { data: members } = await carol.client.from("group_members").select("user_id").eq("group_id", group.id);
  assert.equal(members.length, 3);

  const { data: daveSees } = await dave.client.from("group_members").select("*").eq("group_id", group.id);
  assert.equal(daveSees.length, 0);
});

test("answers are never readable by players", async () => {
  const { data, error } = await users.alice.client.from("puzzle_solutions").select("*");
  assert.ok(error || data.length === 0);
  const { data: pz } = await users.alice.client.from("puzzles").select("*").eq("id", puzzleId).single();
  assert.ok(pz === null || !JSON.stringify(pz).includes("CAT"));
});

// Leave no test puzzles in the library (they'd be offered to real players locally).
after(async () => {
  await admin.from("puzzles").update({ published: false }).in("id", [puzzleId, ...spares]);
});

let game;
test("group game: everyone in the group plays, outsiders can't", async () => {
  const { alice, bob, carol, dave } = users;
  await admin.from("puzzles").update({ published: true }).eq("id", puzzleId);
  game = await rpc(alice, "start_game", { g: group.id, want_size: 3 });
  assert.equal(game.puzzle_id, puzzleId);
  await admin.from("puzzles").update({ published: true }).in("id", spares);
  assert.equal(game.paid_with, "free");

  for (const u of [alice, bob, carol]) {
    const { data } = await u.client.from("games").select("id").eq("id", game.id);
    assert.equal(data.length, 1);
  }
  const { data: daveGames } = await dave.client.from("games").select("id").eq("id", game.id);
  assert.equal(daveGames.length, 0);

  const ok = await bob.client.from("game_cells").insert({ game_id: game.id, idx: 0, letter: "C" }).select().single();
  assert.ifError(ok.error);
  assert.equal(ok.data.filled_by, bob.id, "server records who typed it");

  const bad = await dave.client.from("game_cells").insert({ game_id: game.id, idx: 1, letter: "A" });
  assert.ok(bad.error, "outsider can't type");
  const black = await bob.client.from("game_cells").insert({ game_id: game.id, idx: 4, letter: "X" });
  assert.match(black.error.message, /not_a_square/);
});

test("check, finish, and no edits after finishing", async () => {
  const { alice, bob } = users;
  // Fill the rest, with one mistake at idx 8 (should be E).
  const letters = { 1: "A", 2: "T", 3: "A", 5: "E", 6: "B", 7: "E", 8: "X" };
  for (const [idx, letter] of Object.entries(letters)) {
    const { error } = await alice.client.from("game_cells").upsert({ game_id: game.id, idx: Number(idx), letter });
    assert.ifError(error);
  }
  assert.deepEqual(await rpc(bob, "check_game", { gm: game.id }), [8]);
  let { data: g } = await alice.client.from("games").select("completed_at").eq("id", game.id).single();
  assert.equal(g.completed_at, null);

  await alice.client.from("game_cells").upsert({ game_id: game.id, idx: 8, letter: "E" });
  ({ data: g } = await alice.client.from("games").select("completed_at").eq("id", game.id).single());
  assert.ok(g.completed_at, "game marked complete when every square is right");

  const late = await bob.client.from("game_cells").upsert({ game_id: game.id, idx: 0, letter: "Z" });
  assert.match(late.error.message, /game_finished/);
});

test("reveal fills squares and locks them", async () => {
  const { bob } = users;
  const solo = await rpc(bob, "start_game", { want_size: 3 });
  bobSoloPuzzle = solo.puzzle_id;
  assert.equal(solo.group_id, null);
  await rpc(bob, "reveal_cells", { gm: solo.id, cells: [0, 1] });
  const { data: cells } = await bob.client.from("game_cells").select("*").eq("game_id", solo.id).order("idx");
  assert.deepEqual(cells.map((c) => [c.idx, c.letter, c.revealed]), [[0, "C", true], [1, "A", true]]);
  const edit = await bob.client.from("game_cells").upsert({ game_id: solo.id, idx: 0, letter: "Q" });
  assert.ok(edit.error, "revealed squares can't be changed");
  // Solo games are private.
  const { data } = await users.alice.client.from("games").select("id").eq("id", solo.id);
  assert.equal(data.length, 0);
});

test("group chat: members only, tagged with the game", async () => {
  const { alice, bob, dave } = users;
  const sent = await bob.client.from("messages").insert({ group_id: group.id, game_id: game.id, user_id: bob.id, body: "Got 1-Across!" }).select().single();
  assert.ifError(sent.error);
  const { data: read } = await alice.client.from("messages").select("*").eq("group_id", group.id);
  assert.equal(read.length, 1);
  assert.equal(read[0].game_id, game.id);

  const spoof = await alice.client.from("messages").insert({ group_id: group.id, user_id: bob.id, body: "I'm Bob" });
  assert.ok(spoof.error, "can't post as someone else");
  const outsider = await dave.client.from("messages").insert({ group_id: group.id, user_id: dave.id, body: "hi" });
  assert.ok(outsider.error);
  const { data: daveReads } = await dave.client.from("messages").select("*").eq("group_id", group.id);
  assert.equal(daveReads.length, 0);
});

test("free daily limit, then credits, then subscription", async () => {
  const { carol } = users;
  let a = await rpc(carol, "my_allowance");
  assert.equal(a.free_used_today, 0, "joining alice's game didn't use carol's free starts");
  assert.equal(a.free_per_day, 3);

  for (let i = 0; i < 3; i++) await rpc(carol, "start_game", { want_size: 3 });
  await rpcFails(carol, "start_game", { want_size: 3 }, "daily_limit_reached");

  await admin.from("puzzle_credits").insert({ user_id: carol.id, balance: 1 });
  const paid = await rpc(carol, "start_game", { want_size: 3 });
  assert.equal(paid.paid_with, "credit");
  assert.equal((await rpc(carol, "my_allowance")).credits, 0);
  await rpcFails(carol, "start_game", { want_size: 3 }, "daily_limit_reached");

  const own = await carol.client.from("puzzle_credits").update({ balance: 99 }).eq("user_id", carol.id).select();
  assert.equal(own.data?.length ?? 0, 0, "players can't give themselves credits");

  await admin.from("subscriptions").insert({ user_id: carol.id, active_until: new Date(Date.now() + 86400e3).toISOString(), source: "web" });
  const sub = await rpc(carol, "start_game", { want_size: 3 });
  assert.equal(sub.paid_with, "subscription");
});

test("ownership: hand over, owner-only actions, owner leaves -> most active member", async () => {
  const { alice, bob, carol } = users;
  await rpcFails(bob, "transfer_group_ownership", { g: group.id, new_owner: bob.id }, "not_group_owner");
  await rpc(alice, "transfer_group_ownership", { g: group.id, new_owner: bob.id });
  await rpcFails(alice, "rename_group", { g: group.id, new_name: "Mine" }, "not_group_owner");
  await rpc(bob, "rename_group", { g: group.id, new_name: "Bob's Solvers" });

  // Carol becomes the most active by chatting a lot; alice filled 8 squares earlier.
  for (let i = 0; i < 12; i++) {
    await carol.client.from("messages").insert({ group_id: group.id, user_id: carol.id, body: `msg ${i}` });
  }
  await rpc(bob, "leave_group", { g: group.id });
  const { data: g } = await carol.client.from("groups").select("owner_id").eq("id", group.id).single();
  assert.equal(g.owner_id, carol.id, "most active remaining member becomes owner");
  const { data: bobSees } = await bob.client.from("groups").select("*").eq("id", group.id);
  assert.equal(bobSees.length, 0, "bob is out");

  await rpcFails(alice, "remove_group_member", { g: group.id, member: carol.id }, "not_group_owner");
  await rpc(carol, "remove_group_member", { g: group.id, member: alice.id });
  await rpc(carol, "leave_group", { g: group.id });
  const { count } = await admin.from("groups").select("*", { count: "exact", head: true }).eq("id", group.id);
  assert.equal(count, 0, "last one out deletes the group and its chat");
  const { count: msgs } = await admin.from("messages").select("*", { count: "exact", head: true }).eq("group_id", group.id);
  assert.equal(msgs, 0);
});

test("each member picks their own color; no two in a group share one", async () => {
  const { alice, bob, dave } = users;
  const g = await rpc(alice, "create_group", { group_name: "Colors", member_ids: [bob.id] });
  const colorsOf = async () =>
    Object.fromEntries((await alice.client.from("group_members").select("user_id, color").eq("group_id", g.id)).data.map((m) => [m.user_id, m.color]));
  let c = await colorsOf();
  assert.ok(c[alice.id] && c[bob.id] && c[alice.id] !== c[bob.id], "everyone starts with a different color");

  const palette = await rpc(bob, "player_colors");
  const pick = palette.find((x) => x !== c[alice.id] && x !== c[bob.id]);
  await rpc(bob, "set_my_color", { g: g.id, new_color: pick });
  assert.equal((await colorsOf())[bob.id], pick);

  await assert.rejects(rpc(alice, "set_my_color", { g: g.id, new_color: pick }), /color_taken/);
  await assert.rejects(rpc(alice, "set_my_color", { g: g.id, new_color: "#3a6fd9" }), /color_reserved/, "blue is reserved for revealed letters");
  await assert.rejects(rpc(dave, "set_my_color", { g: g.id, new_color: palette[5] }), /not_a_member/);
  const direct = await bob.client.from("group_members").update({ color: palette[6] }).eq("group_id", g.id).eq("user_id", bob.id).select();
  assert.equal(direct.data?.length ?? 0, 0, "colors only change through set_my_color");

  // A new member gets a color nobody is using.
  await rpc(alice, "add_friend_by_code", { code: dave.profile.friend_code });
  await rpc(alice, "add_group_member", { g: g.id, member: dave.id });
  c = await colorsOf();
  assert.equal(new Set(Object.values(c)).size, 3);
});

test("no links in chat, display names or group names; emojis are fine", async () => {
  const { alice, bob } = users;
  const g = await rpc(alice, "create_group", { group_name: "Safe Chat", member_ids: [bob.id] });
  const say = (body) => bob.client.from("messages").insert({ group_id: g.id, user_id: bob.id, body });
  for (const body of [
    "https://example.com",
    "look at www.foo.net",
    "check bit.ly/abc123",
    "go to example.com now",
    "example dot com",
    "data:image/png;base64,AAAA",
    "javascript:alert(1)",
    "email me: joe@gmail.com",
  ]) {
    const { error } = await say(body);
    assert.match(error?.message ?? "", /links_not_allowed/, `should block: ${body}`);
  }
  for (const body of ["I love crosswords 🎉👍", "e.g. 17-Across", "Mr. Smith, U.S.A., 3.14", "Thanks.So fun", "Data: 3 left"]) {
    const { error } = await say(body);
    assert.ifError(error, `should allow: ${body}`);
  }
  // (Names with links are covered in account.test.mjs; names only change through change_display_name.)
  const name = await bob.client.from("profiles").update({ display_name: "Bob (bob.io)" }).eq("id", bob.id);
  assert.match(name.error?.message ?? "", /use_change_display_name/);
  await assert.rejects(rpc(alice, "rename_group", { g: g.id, new_name: "join at example.com" }), /links_not_allowed_in_name/);
  await assert.rejects(rpc(alice, "create_group", { group_name: "www.spam.net", member_ids: [] }), /links_not_allowed_in_name/);
});

test("a puzzle is never offered to a group if any current member has seen it", async () => {
  const { alice, bob, dave } = users;
  // Dave has played the original test puzzle? No: give him a fresh group and check the rule directly.
  const g = await rpc(dave, "create_group", { group_name: "Seen check", member_ids: [] });
  const code = await rpc(dave, "create_group_invite", { g: g.id });
  await rpc(bob, "join_group", { code });
  // Bob has seen this one (he played it solo), so the group can't have it.
  await assert.rejects(rpc(dave, "start_game", { g: g.id, want_puzzle: bobSoloPuzzle }), /puzzle_already_seen/);
  // Alice's old group was deleted, but she still counts as having seen its puzzle.
  await assert.rejects(rpc(alice, "start_game", { want_puzzle: puzzleId }), /puzzle_already_seen/);
  // Dave alone (solo) hasn't seen it, so he could.
  const choices = await rpc(dave, "puzzle_choices", { g: g.id, want_size: 3 });
  assert.ok(!choices.some((c) => c.puzzle_id === bobSoloPuzzle), "not offered to the group");
  for (const c of choices) assert.ok(["easy", "medium", "hard"].includes(c.level) && c.difficulty_score >= 1 && c.minutes > 0);
  const started = await rpc(dave, "start_game", { g: g.id, want_puzzle: choices[0].puzzle_id });
  assert.equal(started.puzzle_id, choices[0].puzzle_id);
  // Once played, it's seen by everyone in the group: not offered again.
  const again = await rpc(dave, "puzzle_choices", { g: g.id, want_size: 3 });
  assert.ok(!again.some((c) => c.puzzle_id === started.puzzle_id));
  await assert.rejects(rpc(bob, "start_game", { want_puzzle: started.puzzle_id }), /puzzle_already_seen/, "Bob saw it in the group");
  // Someone who worked on a puzzle in a group they later left has still seen it.
  await bob.client.from("game_cells").upsert({ game_id: started.id, idx: 0, letter: "C" });
  await rpc(bob, "leave_group", { g: g.id });
  await assert.rejects(rpc(bob, "start_game", { want_puzzle: started.puzzle_id }), /puzzle_already_seen/);
  assert.ok(alice);
});

test("new puzzles on request: merged duplicates, a daily cap, worker-only claiming", async () => {
  const { carol, dave } = users;
  // Solo: asking twice for the same size and level is one request.
  const r1 = await rpc(carol, "request_puzzle", { want_size: 5, want_level: "easy" });
  const r2 = await rpc(carol, "request_puzzle", { want_size: 5, want_level: "easy" });
  assert.equal(r1.id, r2.id);
  assert.equal(r1.status, "pending");
  // Groups: members only; everyone in the group sees the request.
  const g = await rpc(carol, "create_group", { group_name: `Makers ${run}`, member_ids: [] });
  await rpcFails(dave, "request_puzzle", { g: g.id, want_size: 5, want_level: "hard" }, "not_a_member");
  const rg = await rpc(carol, "request_puzzle", { g: g.id, want_size: 5, want_level: "hard" });
  const open = await rpc(carol, "my_open_puzzle_requests", { g: g.id, want_size: 5 });
  assert.deepEqual(open.map((r) => r.id), [rg.id]);
  assert.deepEqual(await rpc(dave, "my_open_puzzle_requests", { g: g.id, want_size: 5 }), []);
  const { data: daveSees } = await dave.client.from("puzzle_requests").select("id");
  assert.ok(!daveSees.some((r) => r.id === rg.id), "outsiders can't see a group's requests");

  // Daily cap per person.
  await admin.from("app_config").update({ value: "3" }).eq("key", "puzzle_requests_per_day");
  try {
    await rpc(carol, "request_puzzle", { want_size: 7, want_level: "medium" });
    await rpcFails(carol, "request_puzzle", { want_size: 9, want_level: "medium" }, "too_many_puzzle_requests");
    // Joining an open request doesn't count against the cap.
    assert.equal((await rpc(carol, "request_puzzle", { want_size: 5, want_level: "easy" })).id, r1.id);
  } finally {
    await admin.from("app_config").update({ value: "10" }).eq("key", "puzzle_requests_per_day");
  }

  // Only the worker (service role) can claim and finish requests.
  await rpcFails(carol, "claim_puzzle_request", {}, "permission denied");
  await rpcFails(carol, "finish_puzzle_request", { req: r1.id, made: puzzleId, err: null }, "permission denied");
  const others = [];
  let claimed;
  for (;;) {
    const { data, error } = await admin.rpc("claim_puzzle_request");
    if (error) throw error;
    if (!data?.id || data.id === r1.id) { claimed = data; break; }
    others.push(data.id);
  }
  if (others.length) await admin.from("puzzle_requests").update({ status: "pending" }).in("id", others);
  assert.equal(claimed?.id, r1.id, "oldest waiting request is claimed");
  assert.equal(claimed.status, "working");
  const { error: fe } = await admin.rpc("finish_puzzle_request", { req: r1.id, made: spares[9], err: null });
  if (fe) throw fe;
  const { data: done } = await carol.client.from("puzzle_requests").select("status, puzzle_id").eq("id", r1.id).single();
  assert.deepEqual(done, { status: "done", puzzle_id: spares[9] });
  // Once it's done, asking again starts a new request.
  const r3 = await rpc(carol, "request_puzzle", { want_size: 5, want_level: "easy" });
  assert.notEqual(r3.id, r1.id);
  await admin.from("puzzle_requests").delete().eq("requested_by", carol.id);
});

test("live updates reach other players", async () => {
  const { alice, bob } = users;
  await rpc(alice, "add_friend_by_code", { code: users.dave.profile.friend_code });
  const g2 = await rpc(alice, "create_group", { group_name: "Live", member_ids: [bob.id] });
  await admin.from("subscriptions").insert({ user_id: alice.id, active_until: new Date(Date.now() + 86400e3).toISOString(), source: "web" });
  const gm = await rpc(alice, "start_game", { g: g2.id, want_size: 3 });

  const got = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("no realtime event within 20s")), 20000);
    const ch = bob.client
      .channel(`game-${gm.id}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "game_cells", filter: `game_id=eq.${gm.id}` }, (p) => {
        clearTimeout(timer);
        resolve(p);
        bob.client.removeChannel(ch);
      })
      .subscribe(async (s) => {
        if (s === "SUBSCRIBED") {
          // Give the live-updates server a moment to start watching (slow when the machine is busy).
          await new Promise((r) => setTimeout(r, 1500));
          await alice.client.from("game_cells").insert({ game_id: gm.id, idx: 0, letter: "C" });
        }
      });
  });
  const event = await got;
  assert.equal(event.new.letter, "C");
  assert.equal(event.new.filled_by, alice.id);
  await alice.client.realtime.disconnect();
  await bob.client.realtime.disconnect();
});
