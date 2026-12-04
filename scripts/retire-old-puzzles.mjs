// Takes older puzzles out of the pool so new games only get puzzles with the
// newer clues. A puzzle is retired (published = false, nothing deleted) when
// it is not in one of the given folders and no game has ever used it. Puzzles
// someone has played stay, so their games and scores keep working.
//
//   node scripts/retire-old-puzzles.mjs <keep-folder> [<keep-folder> ...]          (preview)
//   node scripts/retire-old-puzzles.mjs <keep-folder> [<keep-folder> ...] --apply   (do it)
//
// Same connection settings as load-puzzles.mjs (SUPABASE_URL and
// SUPABASE_SERVICE_ROLE_KEY for the hosted project).

import fs from "node:fs";
import { serviceClient, findIpuz } from "./load-puzzles.mjs";

const args = process.argv.slice(2);
const apply = args.includes("--apply");
const keepDirs = args.filter((a) => a !== "--apply");
if (!keepDirs.length) {
  console.error("Usage: node scripts/retire-old-puzzles.mjs <folder to keep> [...] [--apply]");
  process.exit(1);
}

const keep = new Set();
for (const d of keepDirs) for (const f of findIpuz(d)) keep.add(JSON.parse(fs.readFileSync(f, "utf8")).title);
console.log(`Keeping ${keep.size} puzzles from ${keepDirs.join(", ")}`);

const db = serviceClient();
async function all(table, cols, filter = (q) => q) {
  const rows = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await filter(db.from(table).select(cols)).range(from, from + 999);
    if (error) throw new Error(`${table}: ${error.message}`);
    rows.push(...data);
    if (data.length < 1000) return rows;
  }
}

const puzzles = await all("puzzles", "id, title, difficulty, size", (q) => q.eq("published", true));
const played = new Set((await all("games", "puzzle_id")).map((g) => g.puzzle_id));

const kept = puzzles.filter((p) => keep.has(p.title));
const old = puzzles.filter((p) => !keep.has(p.title));
const retire = old.filter((p) => !played.has(p.id));
const stay = old.filter((p) => played.has(p.id));

const byLevel = (list) => {
  const c = {};
  for (const p of list) {
    const k = p.size > 15 ? "expert" : p.difficulty;
    c[k] = (c[k] ?? 0) + 1;
  }
  return JSON.stringify(c);
};
console.log(`Published now: ${puzzles.length}`);
console.log(`  new (kept):              ${kept.length} ${byLevel(kept)}`);
console.log(`  old, never played:       ${retire.length} ${byLevel(retire)}  <- retired`);
console.log(`  old, already played:     ${stay.length} (left as they are)`);
if (kept.length < keep.size) console.log(`Note: ${keep.size - kept.length} of the kept puzzles aren't loaded yet.`);

if (!apply) {
  console.log("\nPreview only. Run again with --apply to retire them.");
  process.exit(0);
}
const ids = retire.map((p) => p.id);
for (let i = 0; i < ids.length; i += 200) {
  const { error } = await db.from("puzzles").update({ published: false }).in("id", ids.slice(i, i + 200));
  if (error) throw new Error(error.message);
}
console.log(`Retired ${ids.length} puzzles.`);
