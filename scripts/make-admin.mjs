// Makes an account an admin (or takes it away). Admins can only be added here,
// never from the app. Lower staff roles can be set here too (admins can also
// set those in the app, on the account's page):
//
//   node scripts/make-admin.mjs you@example.com
//   node scripts/make-admin.mjs you@example.com --role moderator
//   node scripts/make-admin.mjs you@example.com --role clue-editor
//   node scripts/make-admin.mjs you@example.com --remove
//
// Same connection settings as load-puzzles.mjs.

import { serviceClient } from "./load-puzzles.mjs";

const email = process.argv[2]?.trim().toLowerCase();
const remove = process.argv.includes("--remove");
const roleArg = process.argv.includes("--role") ? process.argv[process.argv.indexOf("--role") + 1] : "admin";
const ROLES = { admin: "admin", moderator: "moderator", "clue-editor": "clue_editor", clue_editor: "clue_editor" };
const role = ROLES[roleArg];
if (!email || !email.includes("@") || !role) {
  console.error("Usage: node scripts/make-admin.mjs <email> [--role admin|moderator|clue-editor] [--remove]");
  process.exit(1);
}
const roleName = { admin: "an admin", moderator: "a moderator", clue_editor: "a clue editor" }[role];
const db = serviceClient();

let user = null;
for (let page = 1; !user; page++) {
  const { data, error } = await db.auth.admin.listUsers({ page, perPage: 1000 });
  if (error) throw error;
  user = data.users.find((u) => u.email?.toLowerCase() === email) ?? null;
  if (data.users.length < 1000) break;
}
if (!user) {
  console.error(`No account with the email ${email}. Sign up in the app first.`);
  process.exit(1);
}

const { error } = remove
  ? await db.from("admins").delete().eq("user_id", user.id)
  : await db.from("admins").upsert({ user_id: user.id, role });
if (error) throw error;
console.log(
  remove
    ? `${email} is no longer staff.`
    : `${email} is now ${roleName}. Open Me → ${role === "admin" ? "Admin" : "Staff tools"} in the app (you'll be asked to turn on two-factor first).`,
);
