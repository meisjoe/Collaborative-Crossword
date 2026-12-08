// Players report chat messages; moderators remove them or dismiss the report.
import { test, before } from "node:test";
import assert from "node:assert/strict";
import { createClient } from "@supabase/supabase-js";
import { execSync } from "node:child_process";
import { enableTwoFactor } from "./totp.mjs";

const status = JSON.parse(execSync("npx supabase status -o json", { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }));
const service = createClient(status.API_URL, status.SERVICE_ROLE_KEY, { auth: { persistSession: false } });
const run = Date.now().toString(36);
const u = {};
let grp;

async function signUp(name) {
  const client = createClient(status.API_URL, status.ANON_KEY, { auth: { persistSession: false } });
  const { data, error } = await client.auth.signUp({ email: `chatrep-${name}-${run}@example.com`, password: "correct-horse-battery", options: { data: { display_name: `${name}-${run}` } } });
  if (error) throw error;
  return { client, id: data.user.id };
}
const call = async (user, fn, args) => {
  const { data, error } = await user.client.rpc(fn, args);
  return { data, err: error?.message ?? null };
};
const say = async (who, body) => {
  const { data, error } = await u[who].client.from("messages").insert({ group_id: grp, user_id: u[who].id, body }).select().single();
  if (error) throw error;
  return data.id;
};
const queue = async (all = false) => (await call(u.mo, "admin_chat_reports", { include_handled: all })).data;

before(async () => {
  for (const n of ["ana", "ben", "cat", "out", "mo", "boss"]) u[n] = await signUp(n);
  await service.from("admins").insert([
    { user_id: u.mo.id, role: "moderator" },
    { user_id: u.boss.id, role: "admin" },
  ]);
  await enableTwoFactor(u.mo.client);
  const { data: prof } = await u.ana.client.from("profiles").select("friend_code").eq("id", u.ana.id).single();
  for (const n of ["ben", "cat", "boss"]) await u[n].client.rpc("add_friend_by_code", { code: prof.friend_code });
  const { data, error } = await u.ana.client.rpc("create_group", { group_name: "Chatters", member_ids: [u.ben.id, u.cat.id, u.boss.id] });
  if (error) throw error;
  grp = data.id;
});

test("only group members can report, and not their own messages", async () => {
  const m = await say("ben", "you are all slowpokes");
  assert.match((await call(u.out, "report_message", { m, the_reason: "mean" })).err, /not_found/);
  assert.match((await call(u.ben, "report_message", { m, the_reason: "mean" })).err, /cannot_report_yourself/);
  assert.match((await call(u.ana, "report_message", { m, the_reason: "rude" })).err ?? "", /check|violates/);
  // Players can't read reports or the queue.
  assert.match((await call(u.ana, "admin_chat_reports", {})).err, /not_admin/);
});

test("moderators see reports grouped by message and can remove it", async () => {
  const m = await say("ben", "nobody likes you ana");
  assert.equal((await call(u.ana, "report_message", { m, the_reason: "mean", the_note: "Not nice" })).data, true);
  assert.equal((await call(u.cat, "report_message", { m, the_reason: "inappropriate" })).data, true);
  assert.deepEqual((await call(u.ana, "my_message_reports", { g: grp })).data, [m]);
  const row = (await queue()).find((r) => r.message_id === m);
  assert.equal(row.reports, 2);
  assert.equal(row.can_act, true);
  assert.equal(row.reported_user, u.ben.id);
  assert.equal(row.body, "nobody likes you ana");
  assert.deepEqual([...row.reasons].sort(), ["inappropriate", "mean"]);
  assert.deepEqual(row.notes, ["Not nice"]);
  assert.ok((await call(u.mo, "admin_open_chat_reports")).data >= 1);

  assert.equal((await call(u.mo, "admin_handle_chat_report", { m, action: "remove" })).err, null);
  const { data: left } = await u.ana.client.from("messages").select("id").eq("id", m);
  assert.equal(left.length, 0, "message removed from the chat");
  assert.equal((await queue()).find((r) => r.message_id === m), undefined, "no longer waiting");
  const handled = (await queue(true)).find((r) => r.message_id === m);
  assert.equal(handled.status, "removed");
  assert.equal(handled.body, "nobody likes you ana", "the report keeps what was said");
});

test("dismissing leaves the message", async () => {
  const m = await say("cat", "ben spells badly");
  await call(u.ben, "report_message", { m, the_reason: "other" });
  assert.equal((await call(u.mo, "admin_handle_chat_report", { m, action: "dismiss" })).err, null);
  const { data: left } = await u.ana.client.from("messages").select("id").eq("id", m);
  assert.equal(left.length, 1);
  assert.equal((await queue(true)).find((r) => r.message_id === m).status, "dismissed");
});

test("moderators can't act on reports about higher staff or themselves", async () => {
  await service.from("group_members").insert({ group_id: grp, user_id: u.mo.id });
  const mine = (await u.mo.client.from("messages").insert({ group_id: grp, user_id: u.mo.id, body: "moderator here" }).select().single()).data.id;
  await call(u.ana, "report_message", { m: mine, the_reason: "other" });
  assert.equal((await queue()).find((r) => r.message_id === mine).can_act, false);
  assert.match((await call(u.mo, "admin_handle_chat_report", { m: mine, action: "dismiss" })).err, /not_allowed_for_your_role/);
  const m = await say("boss", "hurry up everyone");
  await call(u.ana, "report_message", { m, the_reason: "spam" });
  assert.equal((await queue()).find((r) => r.message_id === m).can_act, false, "queue says so");
  assert.match((await call(u.mo, "admin_handle_chat_report", { m, action: "remove" })).err, /not_allowed_for_your_role/);
});
