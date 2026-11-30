// Push notifications: who gets what, settings, throttling, and the sender.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { createClient } from "@supabase/supabase-js";
import { execSync, execFile } from "node:child_process";
import { promisify } from "node:util";

const status = JSON.parse(execSync("npx supabase status -o json", { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }));
const admin = createClient(status.API_URL, status.SERVICE_ROLE_KEY, { auth: { persistSession: false } });
const sql = (q) => execSync(`psql "${status.DB_URL}" -tA -v ON_ERROR_STOP=1`, { input: q, encoding: "utf8" }).trim();
const run = Date.now().toString(36);
const u = {};
let group, game;

async function account(name) {
  const client = createClient(status.API_URL, status.ANON_KEY, { auth: { persistSession: false } });
  const { data, error } = await client.auth.signUp({ email: `nt-${name}-${run}@example.com`, password: "correct-horse-battery", options: { data: { display_name: `${name}` } } });
  if (error) throw error;
  const { data: profile } = await client.from("profiles").select("*").eq("id", data.user.id).single();
  await admin.from("subscriptions").insert({ user_id: data.user.id, active_until: new Date(Date.now() + 864e5).toISOString(), source: "web" });
  return { client, id: data.user.id, profile };
}
async function rpc(user, fn, args) {
  const { data, error } = await user.client.rpc(fn, args);
  if (error) throw new Error(error.message);
  return data;
}
const outbox = (user, kind) =>
  admin.from("notifications_outbox").select("*").eq("user_id", user.id).eq("kind", kind).order("id").then((r) => r.data);

before(async () => {
  for (const n of ["ann", "bo", "cy"]) u[n] = await account(n);
  await rpc(u.bo, "add_friend_by_code", { code: u.ann.profile.friend_code });
  await rpc(u.cy, "add_friend_by_code", { code: u.ann.profile.friend_code });
  group = await rpc(u.ann, "create_group", { group_name: "Pings", member_ids: [u.bo.id, u.cy.id] });
});

test("being added to a group notifies the people added, not the one adding", async () => {
  assert.equal((await outbox(u.bo, "added_to_group")).length, 1);
  assert.match((await outbox(u.bo, "added_to_group"))[0].body, /ann added you/);
  assert.equal((await outbox(u.ann, "added_to_group")).length, 0);
});

test("a new group puzzle notifies everyone but the starter", async () => {
  game = await rpc(u.ann, "start_game", { g: group.id, want_size: 15 });
  const [n] = await outbox(u.bo, "new_puzzle");
  assert.match(n.body, /ann started a (Easy|Medium|Hard) puzzle/);
  assert.equal(n.data.url, `/game/${game.id}`);
  assert.equal((await outbox(u.ann, "new_puzzle")).length, 0);
});

test("chat is bundled per group, not one notification per message", async () => {
  for (const body of ["hi", "anyone?", "NE corner!"]) await u.ann.client.from("messages").insert({ group_id: group.id, user_id: u.ann.id, body });
  const rows = await outbox(u.bo, "chat");
  assert.equal(rows.length, 1);
  assert.equal(rows[0].data.count, 3);
  assert.match(rows[0].body, /3 new messages, latest from ann: NE corner!/);
  assert.ok(new Date(rows[0].send_after) > new Date(Date.now() + 20e3), "held back briefly");
  assert.equal((await outbox(u.ann, "chat")).length, 0, "not for your own messages");
});

test("turning a kind off stops it", async () => {
  await rpc(u.cy, "set_notification_pref", { kind: "chat", enabled: false });
  const prefs = await rpc(u.cy, "my_notification_prefs", {});
  assert.equal(prefs.chat, false);
  assert.equal(prefs.new_puzzle, true);
  await u.ann.client.from("messages").insert({ group_id: group.id, user_id: u.ann.id, body: "cy?" });
  // Cy's earlier bundle (made before turning it off) stays; nothing new after.
  const before = (await outbox(u.cy, "chat")).length;
  await u.ann.client.from("messages").insert({ group_id: group.id, user_id: u.ann.id, body: "still there?" });
  assert.equal((await outbox(u.cy, "chat")).length, before);
});

test("a friend solving: only after 5 letters, then not again for hours", async () => {
  const type = (i, l) => u.ann.client.from("game_cells").upsert({ game_id: game.id, idx: i, letter: l });
  const squares = JSON.parse(sql(`select json_agg(i - 1) from generate_series(1, 225) i, puzzle_solutions s where s.puzzle_id = '${game.puzzle_id}' and substr(s.solution, i, 1) <> '#'`));
  for (const i of squares.slice(0, 4)) await type(i, "A");
  assert.equal((await outbox(u.bo, "friend_solving")).length, 0, "popping in for a few letters isn't enough");
  await type(squares[4], "A");
  const rows = await outbox(u.bo, "friend_solving");
  assert.equal(rows.length, 1);
  assert.match(rows[0].body, /ann is working on the/);
  // Leaves, comes back, types more: no second one.
  sql(`update cell_entries set typed_at = typed_at - interval '20 minutes' where game_id = '${game.id}'`);
  for (const i of squares.slice(5, 11)) await type(i, "B");
  assert.equal((await outbox(u.bo, "friend_solving")).length, 1);
});

test("friend requests and new friends", async () => {
  const dee = await account("dee");
  await admin.from("group_members").insert({ group_id: group.id, user_id: dee.id });
  await rpc(dee, "send_friend_request", { to_user: u.bo.id });
  assert.match((await outbox(u.bo, "friends")).at(-1).body, /dee wants to be friends/);
  await rpc(u.bo, "respond_friend_request", { from_user: dee.id, accept: true });
  assert.match((await outbox(dee, "friends")).at(-1).body, /You and bo are now friends/);
});

test("a finished group puzzle tells everyone their points; a requested puzzle and a prize are announced", async () => {
  const g2 = await rpc(u.ann, "start_game", { g: group.id, want_size: 15 });
  await admin.from("games").update({ completed_at: new Date().toISOString() }).eq("id", g2.id);
  const done = (await outbox(u.cy, "puzzle_done")).at(-1);
  assert.match(done.body, /puzzle is solved! You earned \d+ points?\./);
  const { data: req } = await admin.from("puzzle_requests").insert({ requested_by: u.cy.id, size: 15, level: "hard", status: "working" }).select().single();
  await admin.from("puzzle_requests").update({ status: "done" }).eq("id", req.id);
  assert.match((await outbox(u.cy, "puzzle_ready")).at(-1).body, /new Hard puzzle you asked for is ready/);
  await admin.from("puzzle_requests").delete().eq("id", req.id);
  const region = sql(`select region from profiles where id = '${u.cy.id}'`) || "x";
  sql(`insert into prize_passes (week, region, user_id, points, starts_at, ends_at, awarded_at)
       values ('2001-01-06', '${region}', '${u.cy.id}', 1, now(), now() + interval '7 days', now())`);
  assert.equal((await outbox(u.cy, "prize")).length, 1);
  sql(`delete from prize_passes where user_id = '${u.cy.id}'`);
});

// ---- the sender, against a stand-in for Expo's push service
let server, received = [];
before(async () => {
  server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (d) => (body += d));
    req.on("end", () => {
      const msgs = JSON.parse(body);
      received.push(...msgs);
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({ data: msgs.map((m) => (m.to.includes("gone") ? { status: "error", details: { error: "DeviceNotRegistered" } } : { status: "ok", id: "x" })) }));
    });
  });
  await new Promise((r) => server.listen(0, r));
});
after(() => server.close());

test("the worker sends what's due to each phone, skips chat already read, and forgets dead phones", async () => {
  await rpc(u.bo, "register_push_token", { token: "ExponentPushToken[bo-phone]", platform: "ios" });
  await rpc(u.bo, "register_push_token", { token: "ExponentPushToken[bo-gone]", platform: "android" });
  // Bo reads the chat before the bundle is due: it's dropped.
  await rpc(u.bo, "mark_group_read", { g: group.id });
  sql(`update notifications_outbox set send_after = now() - interval '1 second' where user_id = '${u.bo.id}' and status = 'pending'`);
  sql(`update notifications_outbox set status = 'skipped' where status = 'pending' and user_id <> '${u.bo.id}'`);
  // (Run it alongside, not blocking: the stand-in push service lives in this process.)
  await promisify(execFile)(process.execPath, ["scripts/notify-worker.mjs", "--once"], {
    env: { ...process.env, PUSH_URL: `http://127.0.0.1:${server.address().port}/` },
    timeout: 60000,
  });
  const kinds = received.filter((m) => m.to.includes("bo-phone")).map((m) => m.data.url);
  assert.ok(kinds.some((url) => url === `/game/${game.id}`), "the new puzzle reached the phone");
  assert.equal((await outbox(u.bo, "chat"))[0].status, "skipped", "chat read in the app isn't pushed");
  const { data: tokens } = await admin.from("push_tokens").select("token").eq("user_id", u.bo.id);
  assert.deepEqual(tokens.map((t) => t.token), ["ExponentPushToken[bo-phone]"], "the uninstalled phone is forgotten");
  const sent = (await admin.from("notifications_outbox").select("status").eq("user_id", u.bo.id).neq("kind", "chat")).data;
  assert.ok(sent.every((r) => r.status === "sent"));
});
