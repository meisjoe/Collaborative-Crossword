// Brings what players taught us back to the puzzle generator: clue ratings the
// daily recalibration changed, and clues admins rewrote or kept. Writes
// generator/data/clue-feedback.tsv, which build-clue-bank.mjs applies.
//
//   node scripts/export-clue-feedback.mjs
//   (cd generator && node scripts/build-clue-bank.mjs <wordnet.xml.gz>)
//
// Same connection settings as load-puzzles.mjs.

import fs from "node:fs";
import { serviceClient } from "./load-puzzles.mjs";

const db = serviceClient();
const rows = [];
for (let from = 0; ; from += 1000) {
  const { data, error } = await db.from("clue_adjustments").select("answer, clue, to_difficulty, reason, new_clue, created_at").order("created_at").range(from, from + 999);
  if (error) throw error;
  rows.push(...data);
  if (data.length < 1000) break;
}
// Latest word on each clue wins.
const latest = new Map();
for (const r of rows) latest.set(`${r.answer}\t${r.clue}`, r);
const out = ["# From players and admins (scripts/export-clue-feedback.mjs): ANSWER, old clue, difficulty, new clue (blank = same wording)."];
for (const r of latest.values()) out.push([r.answer, r.clue, r.to_difficulty ?? "", r.reason === "admin_rewrite" ? r.new_clue : ""].join("\t"));
fs.writeFileSync(new URL("../generator/data/clue-feedback.tsv", import.meta.url), out.join("\n") + "\n");
console.log(`Wrote ${latest.size} clue updates to generator/data/clue-feedback.tsv`);
