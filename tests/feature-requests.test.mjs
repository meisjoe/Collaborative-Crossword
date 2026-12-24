// Players suggest features, back the ones they want, and see them ranked by
// donations then votes. New suggestions wait for a moderator before anyone
// else sees them.
import { test, before } from "node:test";
import assert from "node:assert/strict";
import { createClient } from "@supabase/supabase-js";
import { execSync } from "node:child_process";
import { enableTwoFactor } from "./totp.mjs";

const status = JSON.parse(execSync("npx supabase status -o json", { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }));
const service = createClient(status.API_URL, status.SERVICE_ROLE_KEY, { auth: { persistSession: false } });
const run = Date.now().toString(36);
const u = {};
const ids = {};

async function signUp(name) {
  const client = createClient(status.API_URL, status.ANON_KEY, { auth: { persistSession: false } });
  const { data, error } = await client.auth.signUp({ email: `feat-${name}-${run}@example.com`, password: "correct-horse-battery", options: { data: { display_name: `${name}-${run}` } } });
  if (error) throw error;
  return { client, id: data.user.id };
}
const call = async (user, fn, args) => {
  const { data, error } = await user.client.rpc(fn, args);
  return { data, err: error?.message ?? null };
};
const list = async (who) => (await call(u[who], "feature_requests_list")).data;
const find = async (who, id) => (await list(who)).find((r) => r.id === id);
const approve = (id, title, statusValue = "open", note = null, hidden = false) =>
  call(u.mod, "admin_update_feature_request", { r: id, the_title: title, the_details: null, the_status: statusValue, the_note: note, is_hidden: hidden });

before(async () => {
  for (const n of ["ana", "ben", "cal", "mod", "ed"]) u[n] = await signUp(n);
  await service.from("admins").insert([{ user_id: u.mod.id, role: "moderator" }, { user_id: u.ed.id, role: "clue_editor" }]);
  await enableTwoFactor(u.mod.client);
  await enableTwoFactor(u.ed.client);
});

test("suggestions are checked and limited", async () => {
  assert.match((await call(u.ana, "submit_feature_request", { the_title: "Hi" })).err, /title_too_short/);
  assert.match((await call(u.ana, "submit_feature_request", { the_title: "x".repeat(81) })).err, /title_too_long/);
  assert.match((await call(u.ana, "submit_feature_request", { the_title: "Visit example.com for ideas" })).err, /links_not_allowed/);
  assert.match((await call(u.ana, "submit_feature_request", { the_title: "Good title", the_details: "see https://x.io" })).err, /links_not_allowed/);
  const anon = createClient(status.API_URL, status.ANON_KEY, { auth: { persistSession: false } });
  assert.ok((await anon.rpc("submit_feature_request", { the_title: "Anonymous idea" })).error);
});

test("a new suggestion is only visible to its author and staff until approved", async () => {
  const { data, err } = await call(u.ana, "submit_feature_request", { the_title: "  Dark   mode for the grid ", the_details: "Easier at night" });
  assert.equal(err, null);
  ids.dark = data;
  const mine = await find("ana", ids.dark);
  assert.equal(mine.title, "Dark mode for the grid");
  assert.equal(mine.status, "review");
  assert.equal(mine.mine, true);
  assert.equal(mine.i_voted, true, "you back your own suggestion");
  assert.equal(Number(mine.votes), 1);
  assert.equal(await find("ben", ids.dark), undefined, "others can't see it yet");
  assert.match((await call(u.ben, "vote_feature_request", { r: ids.dark })).err, /not_found/);
  // Staff see it waiting.
  assert.ok(Number((await call(u.mod, "admin_open_feature_reviews")).data) >= 1);
  const row = (await call(u.mod, "admin_feature_requests")).data.find((r) => r.id === ids.dark);
  assert.equal(row.author_name, `ana-${run}`);
  // Clue editors and players can't use the staff tools.
  assert.match((await call(u.ed, "admin_feature_requests")).err, /not_admin/);
  assert.match((await call(u.ana, "admin_update_feature_request", { r: ids.dark, the_title: "x", the_details: null, the_status: "done", the_note: null, is_hidden: false })).err, /not_admin/);
  // No direct table access.
  const { data: rows } = await u.ana.client.from("feature_requests").select("*");
  assert.ok(!rows || rows.length === 0);
  assert.ok((await u.ana.client.from("feature_donations").insert({ amount_cents: 100, provider: "manual" })).error);
});

test("approved requests collect votes and rank by donations, then votes", async () => {
  assert.equal((await approve(ids.dark, "Dark mode for the grid")).err, null);
  ids.hints = (await call(u.ben, "submit_feature_request", { the_title: "Weekly themed puzzles" })).data;
  assert.equal((await approve(ids.hints, "Weekly themed puzzles", "open", "Love this idea")).err, null);

  assert.equal(Number((await call(u.ben, "vote_feature_request", { r: ids.dark })).data), 2);
  assert.equal(Number((await call(u.cal, "vote_feature_request", { r: ids.dark })).data), 3);
  assert.equal(Number((await call(u.cal, "vote_feature_request", { r: ids.dark })).data), 3, "voting twice counts once");
  assert.equal(Number((await call(u.cal, "vote_feature_request", { r: ids.dark, want: false })).data), 2, "votes can be taken back");

  let order = (await list("cal")).map((r) => r.id).filter((id) => id === ids.dark || id === ids.hints);
  assert.deepEqual(order, [ids.dark, ids.hints], "more votes ranks higher");
  assert.equal((await find("cal", ids.hints)).staff_note, "Love this idea");

  // A donation (written by the payment webhook, here the service role) outranks votes.
  const { error } = await service.from("feature_donations").insert({ request_id: ids.hints, user_id: u.cal.id, amount_cents: 300, provider: "manual", provider_ref: `t-${run}` });
  assert.equal(error, null);
  const hints = await find("cal", ids.hints);
  assert.equal(hints.donated_cents, undefined, "players don't see donation amounts");
  assert.equal(hints.donors, undefined);
  const staffRow = (await call(u.mod, "admin_feature_requests")).data.find((r) => r.id === ids.hints);
  assert.equal(Number(staffRow.donated_cents), 300, "moderators and admins do");
  assert.equal(Number(staffRow.donors), 1);
  order = (await list("cal")).map((r) => r.id).filter((id) => id === ids.dark || id === ids.hints);
  assert.deepEqual(order, [ids.hints, ids.dark]);
});

test("merging a duplicate moves its votes and hides it", async () => {
  ids.dup = (await call(u.cal, "submit_feature_request", { the_title: "Night theme please" })).data;
  assert.equal((await call(u.mod, "admin_merge_feature_request", { dup: ids.dup, keep: ids.dark })).err, null);
  assert.equal(await find("cal", ids.dup), undefined, "the duplicate is gone from the list");
  const dark = await find("cal", ids.dark);
  assert.equal(Number(dark.votes), 3, "its author's vote moved over");
  assert.equal(dark.i_voted, true);
  assert.match((await call(u.mod, "admin_merge_feature_request", { dup: ids.dark, keep: ids.dark })).err, /same_request/);
});

test("done requests stop taking votes and hidden ones disappear", async () => {
  assert.equal((await approve(ids.dark, "Dark mode for the grid", "done", "Shipped in the last update")).err, null);
  assert.match((await call(u.cal, "vote_feature_request", { r: ids.dark, want: false })).err, /voting_closed/);
  assert.equal((await find("ben", ids.dark)).status, "done");
  assert.equal((await approve(ids.hints, "Weekly themed puzzles", "open", null, true)).err, null);
  assert.equal(await find("ben", ids.hints), undefined);
  assert.match((await call(u.ben, "vote_feature_request", { r: ids.hints })).err, /not_found/);
});

test("five suggestions a day", async () => {
  for (let i = 0; i < 4; i++) assert.equal((await call(u.ben, "submit_feature_request", { the_title: `Idea number ${i}` })).err, null);
  assert.match((await call(u.ben, "submit_feature_request", { the_title: "One idea too many" })).err, /too_many_requests/);
});
