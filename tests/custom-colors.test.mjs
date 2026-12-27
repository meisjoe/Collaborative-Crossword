// Custom letter colors: any readable color, as long as it's clearly different
// from the other members' colors and from the grid's reserved colors; the
// palette follows the same rule; recent custom colors are remembered.
import { test, before } from "node:test";
import assert from "node:assert/strict";
import { createClient } from "@supabase/supabase-js";
import { execSync } from "node:child_process";

const status = JSON.parse(execSync("npx supabase status -o json", { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }));
const sql = (q) => execSync(`psql "${status.DB_URL}" -tA -v ON_ERROR_STOP=1`, { input: q, encoding: "utf8" }).trim();
const run = Date.now().toString(36);
const u = {};
let g;

async function signUp(name) {
  const client = createClient(status.API_URL, status.ANON_KEY, { auth: { persistSession: false } });
  const { data, error } = await client.auth.signUp({ email: `colors-${name}-${run}@example.com`, password: "correct-horse-battery", options: { data: { display_name: `${name}-${run}` } } });
  if (error) throw error;
  return { client, id: data.user.id };
}
const rpc = async (who, fn, args) => {
  const { data, error } = await u[who].client.rpc(fn, args);
  if (error) throw new Error(`${fn}: ${error.message}`);
  return data;
};
const color = (who) => sql(`select color from group_members where group_id = '${g.id}' and user_id = '${u[who].id}'`);

before(async () => {
  for (const n of ["ann", "bo", "cy"]) u[n] = await signUp(n);
  g = await rpc("ann", "create_group", { group_name: `Colors ${run}` });
  sql(`insert into group_members (group_id, user_id) values ('${g.id}', '${u.bo.id}')`);
});

test("a readable custom color of my own works, and is remembered", async () => {
  await rpc("ann", "set_my_color", { g: g.id, new_color: "#1E7A8C" });
  assert.equal(color("ann"), "#1e7a8c", "stored lower case");
  assert.deepEqual(await rpc("ann", "my_recent_colors"), ["#1e7a8c"]);
});

test("too close to another member's color is refused, even if not identical", async () => {
  await assert.rejects(rpc("bo", "set_my_color", { g: g.id, new_color: "#1e7a8c" }), /color_taken/);
  await assert.rejects(rpc("bo", "set_my_color", { g: g.id, new_color: "#20808f" }), /color_taken/, "a near twin");
  await rpc("bo", "set_my_color", { g: g.id, new_color: "#00695c" });
  assert.equal(color("bo"), "#00695c");
});

test("the palette follows the same rule: no near-identical purples in one group", async () => {
  await rpc("ann", "set_my_color", { g: g.id, new_color: "#9333ea" });
  await assert.rejects(rpc("bo", "set_my_color", { g: g.id, new_color: "#7c3aed" }), /color_taken/);
});

test("unreadable, reserved and malformed colors are refused", async () => {
  await assert.rejects(rpc("bo", "set_my_color", { g: g.id, new_color: "#ffe066" }), /color_too_light/);
  await assert.rejects(rpc("bo", "set_my_color", { g: g.id, new_color: "#3c70db" }), /color_reserved/, "revealed-letter blue");
  await assert.rejects(rpc("bo", "set_my_color", { g: g.id, new_color: "#222222" }), /color_reserved/, "looks like plain text");
  for (const bad of ["red", "#12345", "#gggggg", "#1234567"]) await assert.rejects(rpc("bo", "set_my_color", { g: g.id, new_color: bad }), /not_a_color/, bad);
  await assert.rejects(rpc("cy", "set_my_color", { g: g.id, new_color: "#1e7a8c" }), /not_a_member/);
});

test("recent colors: newest first, no repeats, at most six; palette picks aren't added", async () => {
  for (const c of ["#6b2fa3", "#2f6b1e", "#8a5a00", "#1e7a8c", "#a3164d", "#5c3d99", "#7a4a1e"]) await rpc("ann", "set_my_color", { g: g.id, new_color: c });
  await rpc("ann", "set_my_color", { g: g.id, new_color: "#2f9e6b" });
  assert.deepEqual(await rpc("ann", "my_recent_colors"), ["#7a4a1e", "#5c3d99", "#a3164d", "#1e7a8c", "#8a5a00", "#2f6b1e"]);
});

test("a new member gets a palette color clearly different from everyone's", async () => {
  sql(`insert into group_members (group_id, user_id) values ('${g.id}', '${u.cy.id}')`);
  const mine = color("cy");
  const rows = sql(`select round(min(color_distance('${mine}', color))) from group_members where group_id = '${g.id}' and user_id <> '${u.cy.id}'`);
  assert.ok(Number(rows) >= 20, `distance ${rows}`);
});

test("the app's color math matches the database's", async () => {
  const { colorDistance, contrastWithWhite } = await import("../app/lib/colors.ts");
  for (const [a, b] of [["#9333ea", "#7c3aed"], ["#2f9e6b", "#c2410c"], ["#1e7a8c", "#20808f"]]) {
    assert.equal(colorDistance(a, b).toFixed(3), Number(sql(`select color_distance('${a}', '${b}')`)).toFixed(3));
  }
  assert.equal(contrastWithWhite("#ca8a04").toFixed(3), Number(sql(`select color_contrast_white('#ca8a04')`)).toFixed(3));
});
