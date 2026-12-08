// Chat reactions (members only, your own only) and @mentions (an immediate
// "mention" notification instead of the bundled chat one).
import { test, before } from "node:test";
import assert from "node:assert/strict";
import { createClient } from "@supabase/supabase-js";
import { execSync } from "node:child_process";

const status = JSON.parse(execSync("npx supabase status -o json", { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }));
const service = createClient(status.API_URL, status.SERVICE_ROLE_KEY, { auth: { persistSession: false } });
const run = Date.now().toString(36);
const u = {};
let grp;

async function signUp(key, name) {
  const client = createClient(status.API_URL, status.ANON_KEY, { auth: { persistSession: false } });
  const { data, error } = await client.auth.signUp({ email: `react-${key}-${run}@example.com`, password: "correct-horse-battery", options: { data: { display_name: name } } });
  if (error) throw error;
  return { client, id: data.user.id, name };
}
const say = async (who, body) => {
  const { data, error } = await u[who].client.from("messages").insert({ group_id: grp, user_id: u[who].id, body }).select().single();
  if (error) throw error;
  return data.id;
};
const outbox = async (who) => (await service.from("notifications_outbox").select("kind, title, body").eq("user_id", u[who].id).eq("group_id", grp).order("id")).data;

before(async () => {
  u.sam = await signUp("sam", `Sam Lee ${run}`);
  u.sa = await signUp("sa", `Sam ${run}`);
  u.ana = await signUp("ana", `Ana ${run}`);
  u.out = await signUp("out", `Out ${run}`);
  const { data: prof } = await u.ana.client.from("profiles").select("friend_code").eq("id", u.ana.id).single();
  for (const n of ["sam", "sa"]) await u[n].client.rpc("add_friend_by_code", { code: prof.friend_code });
  const { data, error } = await u.ana.client.rpc("create_group", { group_name: "Reactors", member_ids: [u.sam.id, u.sa.id] });
  if (error) throw error;
  grp = data.id;
});

test("members react to messages; only their own reactions; others can't see", async () => {
  const m = await say("ana", "finished the top row!");
  assert.equal((await u.sam.client.from("message_reactions").insert({ message_id: m, user_id: u.sam.id, emoji: "🎉" })).error, null);
  assert.equal((await u.sa.client.from("message_reactions").insert({ message_id: m, user_id: u.sa.id, emoji: "🎉" })).error, null);
  // Not in the set, not as someone else, not from outside the group.
  assert.ok((await u.sam.client.from("message_reactions").insert({ message_id: m, user_id: u.sam.id, emoji: "💩" })).error);
  assert.ok((await u.sam.client.from("message_reactions").insert({ message_id: m, user_id: u.ana.id, emoji: "👍" })).error);
  assert.ok((await u.out.client.from("message_reactions").insert({ message_id: m, user_id: u.out.id, emoji: "👍" })).error);
  const { data } = await u.ana.client.from("message_reactions").select("emoji, group_id").eq("message_id", m);
  assert.equal(data.length, 2);
  assert.equal(data[0].group_id, grp, "group copied from the message");
  assert.equal((await u.out.client.from("message_reactions").select("*").eq("message_id", m)).data.length, 0);
  // Taking one back only removes your own.
  await u.ana.client.from("message_reactions").delete().eq("message_id", m);
  assert.equal((await u.sam.client.from("message_reactions").select("*").eq("message_id", m)).data.length, 2);
  await u.sam.client.from("message_reactions").delete().match({ message_id: m, user_id: u.sam.id, emoji: "🎉" });
  assert.equal((await u.ana.client.from("message_reactions").select("*").eq("message_id", m)).data.length, 1);
});

test("@mentions notify that person straight away, matching the whole name", async () => {
  await say("ana", `nice one @sam lee ${run}! want to start the hard one?`);
  const sam = await outbox("sam");
  const mention = sam.find((n) => n.kind === "mention");
  assert.ok(mention, "Sam Lee got a mention");
  assert.match(mention.title, new RegExp(`Ana ${run} mentioned you in Reactors`));
  assert.ok(!sam.some((n) => n.kind === "chat" && /nice one/.test(n.body)), "not also bundled into chat");
  // "@Sam <run>" isn't in that message (it's "@sam lee <run>"), so Sam just gets the chat bundle.
  const sa = await outbox("sa");
  assert.ok(!sa.some((n) => n.kind === "mention"));
  assert.ok(sa.some((n) => n.kind === "chat"));
});

test("turning mentions off falls back to the chat bundle", async () => {
  await u.sa.client.rpc("set_notification_pref", { kind: "mention", enabled: false });
  await say("ana", `@Sam ${run} you there?`);
  const sa = await outbox("sa");
  assert.ok(!sa.some((n) => n.kind === "mention"));
  assert.ok(sa.some((n) => n.kind === "chat"));
});
