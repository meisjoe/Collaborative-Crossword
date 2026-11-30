// Friend suggestions (only from groups you're in now) and friend requests.
import { test, before } from "node:test";
import assert from "node:assert/strict";
import { createClient } from "@supabase/supabase-js";
import { execSync } from "node:child_process";

const status = JSON.parse(execSync("npx supabase status -o json", { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }));
const run = Date.now().toString(36);
const u = {};

async function signUp(name) {
  const client = createClient(status.API_URL, status.ANON_KEY, { auth: { persistSession: false } });
  const { data, error } = await client.auth.signUp({
    email: `fr-${name}-${run}@example.com`,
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
const suggestionIds = async (user) => (await rpc(user, "friend_suggestions")).map((s) => s.user_id);
const friendsOf = async (user) =>
  (await user.client.from("friendships").select("user_a, user_b")).data.map((f) => (f.user_a === user.id ? f.user_b : f.user_a));

let group;
before(async () => {
  for (const n of ["owen", "pia", "quinn", "rae", "sam", "tia"]) u[n] = await signUp(n);
  // Owen's group: Pia and Quinn join by invite link (so none of them are friends).
  group = await rpc(u.owen, "create_group", { group_name: `Book Club ${run}`, member_ids: [] });
  const code = await rpc(u.owen, "create_group_invite", { g: group.id });
  for (const n of ["pia", "quinn", "sam", "tia"]) await rpc(u[n], "join_group", { code });
  // Rae is in a different group, with nobody here.
  await rpc(u.rae, "create_group", { group_name: `Elsewhere ${run}`, member_ids: [] });
});

test("suggestions are people from your current groups only", async () => {
  const s = await rpc(u.pia, "friend_suggestions");
  const ids = s.map((x) => x.user_id);
  assert.ok(ids.includes(u.owen.id) && ids.includes(u.quinn.id));
  assert.ok(!ids.includes(u.rae.id), "no shared group, no suggestion");
  assert.ok(!ids.includes(u.pia.id), "never yourself");
  assert.deepEqual(s.find((x) => x.user_id === u.owen.id).shared_groups, [`Book Club ${run}`]);
});

test("no friends of friends", async () => {
  // Rae becomes Owen's friend by friend link; Pia still shares no group with Rae.
  await rpc(u.rae, "add_friend_by_code", { code: u.owen.profile.friend_code });
  assert.ok(!(await suggestionIds(u.pia)).includes(u.rae.id));
});

test("requests need a shared group", async () => {
  await assert.rejects(rpc(u.pia, "send_friend_request", { to_user: u.rae.id }), /no_shared_group/);
});

test("request, then accept", async () => {
  assert.equal(await rpc(u.pia, "send_friend_request", { to_user: u.owen.id }), "requested");
  const mine = (await rpc(u.pia, "friend_suggestions")).find((s) => s.user_id === u.owen.id);
  assert.equal(mine.requested, true, "Pia sees it as requested");
  const incoming = await rpc(u.owen, "incoming_friend_requests");
  assert.deepEqual(incoming.map((r) => r.user_id), [u.pia.id]);
  assert.ok(!(await suggestionIds(u.owen)).includes(u.pia.id), "shown as a request, not a suggestion");

  await rpc(u.owen, "respond_friend_request", { from_user: u.pia.id, accept: true });
  assert.ok((await friendsOf(u.pia)).includes(u.owen.id));
  assert.ok(!(await suggestionIds(u.pia)).includes(u.owen.id), "friends aren't suggested");
  assert.equal((await rpc(u.owen, "incoming_friend_requests")).length, 0);
});

test("decline is silent and can't be resent", async () => {
  await rpc(u.sam, "send_friend_request", { to_user: u.owen.id });
  await rpc(u.owen, "respond_friend_request", { from_user: u.sam.id, accept: false });
  assert.equal((await rpc(u.owen, "incoming_friend_requests")).length, 0, "gone from Owen's list");
  const sams = (await rpc(u.sam, "friend_suggestions")).find((s) => s.user_id === u.owen.id);
  assert.equal(sams.requested, true, "Sam still just sees 'requested'");
  await rpc(u.sam, "cancel_friend_request", { to_user: u.owen.id });
  await rpc(u.sam, "send_friend_request", { to_user: u.owen.id });
  assert.equal((await rpc(u.owen, "incoming_friend_requests")).length, 0, "cancelling and re-sending doesn't bring it back");
});

test("asking each other makes you friends", async () => {
  assert.equal(await rpc(u.quinn, "send_friend_request", { to_user: u.tia.id }), "requested");
  assert.equal(await rpc(u.tia, "send_friend_request", { to_user: u.quinn.id }), "friends");
  assert.ok((await friendsOf(u.quinn)).includes(u.tia.id));
});

test("hide a suggestion", async () => {
  assert.ok((await suggestionIds(u.quinn)).includes(u.sam.id));
  await rpc(u.quinn, "hide_suggestion", { hidden: u.sam.id });
  assert.ok(!(await suggestionIds(u.quinn)).includes(u.sam.id));
});

test("leaving the group ends the suggestion", async () => {
  assert.ok((await suggestionIds(u.tia)).includes(u.sam.id));
  await rpc(u.sam, "leave_group", { g: group.id });
  assert.ok(!(await suggestionIds(u.tia)).includes(u.sam.id));
  await assert.rejects(rpc(u.tia, "send_friend_request", { to_user: u.sam.id }), /no_shared_group/);
});

test("only requests sent to you are readable directly (for the badge); senders never see theirs", async () => {
  const { data, error } = await u.owen.client.from("friend_requests").select("*");
  assert.equal(error, null);
  assert.ok(data.every((r) => r.to_user === u.owen.id), "only requests to you");
  // Whoever sent a request can't read it back, so they never learn it was declined.
  for (const who of Object.values(u)) {
    const { data: mine } = await who.client.from("friend_requests").select("*").eq("from_user", who.id);
    assert.deepEqual(mine ?? [], []);
  }
});
