// Makes an account an admin (or takes it away). Admins can only be added here,
// never from the app.
//
//   node scripts/make-admin.mjs you@example.com
//   node scripts/make-admin.mjs you@example.com --remove
//
// Same connection settings as load-puzzles.mjs.

import { serviceClient } from "./load-puzzles.mjs";

const email = process.argv[2]?.trim().toLowerCase();
const remove = process.argv.includes("--remove");
if (!email || !email.includes("@")) {
  console.error("Usage: node scripts/make-admin.mjs <email> [--remove]");
  process.exit(1);
}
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
  : await db.from("admins").upsert({ user_id: user.id });
if (error) throw error;
console.log(remove ? `${email} is no longer an admin.` : `${email} is now an admin. Open Me → Admin in the app (you'll be asked to turn on two-factor first).`);
