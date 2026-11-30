// Unread group chat counts.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createClient } from "@supabase/supabase-js";
import { execSync } from "node:child_process";

const status = JSON.parse(execSync("npx supabase status -o json", { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }));
const run = Date.now().toString(36);
async function account(name) {
  const client = createClient(status.API_URL, status.ANON_KEY, { auth: { persistSession: false } });
  const { data, error } = await client.auth.signUp({ email: `ur-${name}-${run}@example.com`, password: "correct-horse-battery", options: { data: { display_name: name } } });
  if (error) throw error;
  const { data: profile } = await client.from("profiles").select("*").eq("id", data.user.id).single();
  return { client, id: data.user.id, profile };
}
const say = (u, g, body) => u.client.from("messages").insert({ group_id: g, user_id: u.id, body });
const unreadIn = async (u, g) => ((await u.client.rpc("my_unread")).data.find((r) => r.group_id === g)?.unread ?? 0);

test("others' messages count as unread until read; your own never do; history before joining doesn't", async () => {
  const ivy = await account("ivy"), jo = await account("jo"), kai = await account("kai");
  await jo.client.rpc("add_friend_by_code", { code: ivy.profile.friend_code });
  await kai.client.rpc("add_friend_by_code", { code: ivy.profile.friend_code });
  const { data: g } = await ivy.client.rpc("create_group", { group_name: "Unread", member_ids: [jo.id] });
  await say(jo, g.id, "one");
  await say(jo, g.id, "two");
  await say(ivy, g.id, "mine");
  assert.equal(await unreadIn(ivy, g.id), 2);
  assert.equal(await unreadIn(jo, g.id), 1);
  await ivy.client.rpc("mark_group_read", { g: g.id });
  assert.equal(await unreadIn(ivy, g.id), 0);
  await say(jo, g.id, "three");
  assert.equal(await unreadIn(ivy, g.id), 1, "read state is kept per person on the server, so every device agrees");
  // Kai joins later: the old chat isn't new to him.
  await ivy.client.from("group_members").insert({ group_id: g.id, user_id: kai.id });
  const { data: kaiRows } = await kai.client.rpc("my_unread");
  if (kaiRows.some((r) => r.group_id === g.id)) assert.equal(await unreadIn(kai, g.id), 0);
  // Only members can mark a group read.
  const out = await account("out");
  const { error } = await out.client.rpc("mark_group_read", { g: g.id });
  assert.match(error.message, /not_a_member/);
});
