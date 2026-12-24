// Prints the feature request list, ranked the way players see it (money
// donated toward each idea, then votes), so a developer or Claude can pick
// what to build next.
//
//   node scripts/feature-requests.mjs            (ideas still wanted, plus ones waiting for review)
//   node scripts/feature-requests.mjs --all      (also done, not planned and hidden)
//   node scripts/feature-requests.mjs --json     (machine-readable)
//   node scripts/feature-requests.mjs --out docs/feature-requests.md
//
// Same connection settings as load-puzzles.mjs (local database by default;
// SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY for the hosted one).

import fs from "node:fs";
import { serviceClient } from "./load-puzzles.mjs";

const args = process.argv.slice(2);
const all = args.includes("--all");
const out = args.includes("--out") ? args[args.indexOf("--out") + 1] : null;
const db = serviceClient();

const fetchAll = async (table, cols) => {
  const rows = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await db.from(table).select(cols).range(from, from + 999);
    if (error) throw error;
    rows.push(...data);
    if (data.length < 1000) break;
  }
  return rows;
};

const requests = await fetchAll("feature_requests", "id, title, details, status, hidden, merged_into, staff_note, created_at, updated_at");
const votes = await fetchAll("feature_votes", "request_id");
const donations = await fetchAll("feature_donations", "request_id, user_id, amount_cents, refunded_at");

const voteCount = new Map();
for (const v of votes) voteCount.set(v.request_id, (voteCount.get(v.request_id) ?? 0) + 1);
const money = new Map();
const donors = new Map();
for (const d of donations) {
  if (d.refunded_at || d.request_id == null) continue;
  money.set(d.request_id, (money.get(d.request_id) ?? 0) + d.amount_cents);
  if (!donors.has(d.request_id)) donors.set(d.request_id, new Set());
  donors.get(d.request_id).add(d.user_id);
}

const STATUS = { review: "Waiting for review", open: "Suggested", planned: "Planned", in_progress: "In progress", done: "Done", declined: "Not planned" };
const ACTIVE = ["in_progress", "planned", "open"];
const rows = requests
  .map((r) => ({ ...r, votes: voteCount.get(r.id) ?? 0, donated_cents: money.get(r.id) ?? 0, donors: donors.get(r.id)?.size ?? 0 }))
  .filter((r) => all || (!r.hidden && (ACTIVE.includes(r.status) || r.status === "review")))
  .sort((a, b) => b.donated_cents - a.donated_cents || b.votes - a.votes || b.created_at.localeCompare(a.created_at));

if (args.includes("--json")) {
  console.log(JSON.stringify(rows, null, 2));
  process.exit(0);
}

const dollars = (c) => `$${(c / 100).toFixed(c % 100 ? 2 : 0)}`;
const line = (r, i) => {
  const support = [`${r.votes} vote${r.votes === 1 ? "" : "s"}`];
  if (r.donated_cents) support.push(`${dollars(r.donated_cents)} from ${r.donors}`);
  const tags = [STATUS[r.status]];
  if (r.hidden) tags.push(r.merged_into ? `merged into #${r.merged_into}` : "hidden");
  let s = `${i + 1}. #${r.id} **${r.title}** (${tags.join(", ")}; ${support.join(", ")})`;
  if (r.details) s += `\n   ${r.details.replace(/\s+/g, " ")}`;
  if (r.staff_note) s += `\n   Note to players: ${r.staff_note}`;
  return s;
};

const sections = [
  ["Being built or planned", rows.filter((r) => !r.hidden && (r.status === "in_progress" || r.status === "planned"))],
  ["Wanted by players", rows.filter((r) => !r.hidden && r.status === "open")],
  ["Waiting for review (not public yet)", rows.filter((r) => !r.hidden && r.status === "review")],
];
if (all) sections.push(["Done", rows.filter((r) => !r.hidden && r.status === "done")], ["Not planned", rows.filter((r) => !r.hidden && r.status === "declined")], ["Hidden or merged", rows.filter((r) => r.hidden)]);

const text = [
  `# Feature requests (${new Date().toISOString().slice(0, 10)})`,
  "",
  "Ranked by money donated toward each idea, then votes.",
  ...sections.flatMap(([name, list]) => (list.length ? ["", `## ${name}`, "", ...list.map(line)] : [])),
  "",
].join("\n");

if (out) {
  fs.writeFileSync(out, text);
  console.log(`Wrote ${rows.length} requests to ${out}`);
} else {
  console.log(rows.length ? text : "No feature requests yet.");
}
