// Finishes a generated themed puzzle: puts in hand-written clues (theme
// answers and any fixes), the theme's reveal, and when it runs, then saves it
// under data/themed/ ready for load-puzzles.mjs.
//
//   node scripts/finish-themed.mjs <generated puzzle.ipuz> <edits.json>
//
// edits.json: { "weekly": "2027-01-03" (or "daily": "2027-01-01"),
//   "title": "Winter Fun", "note": "Shown after solving...",
//   "clues": { "20A": "Clue text", "13D": "..." } }
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { previewHtml } from "../generator/src/preview.js";

const [src, editsFile] = process.argv.slice(2);
if (!src || !editsFile) {
  console.error("Usage: node scripts/finish-themed.mjs <puzzle.ipuz> <edits.json>");
  process.exit(1);
}
const ipuz = JSON.parse(fs.readFileSync(src, "utf8"));
const edits = JSON.parse(fs.readFileSync(editsFile, "utf8"));
const editor = (ipuz["org.crossword-generator:editor"] ??= {});

const unused = new Set(Object.keys(edits.clues ?? {}));
const missing = [];
for (const dir of ["Across", "Down"]) {
  for (const c of ipuz.clues[dir]) {
    const id = `${c.number}${dir[0]}`;
    if (edits.clues?.[id]) {
      c.clue = edits.clues[id];
      unused.delete(id);
    }
    if (c.theme && !edits.clues?.[id]) missing.push(`${id} ${c.answer}`);
    if (!c.clue || /\(clue needed\)|form of _+|\(usually plural\)/.test(c.clue)) missing.push(`${id} ${c.answer}: "${c.clue}"`);
  }
}
if (unused.size) throw new Error(`No such clue: ${[...unused].join(", ")}`);
if (missing.length) throw new Error(`Still needs a written clue: ${missing.join("; ")}`);

ipuz.title = edits.title ?? ipuz.title;
editor.theme = edits.title ?? editor.theme;
editor.themeNote = edits.note ?? null;
editor.schedule = edits.weekly ? { weekly: edits.weekly } : edits.daily ? { daily: edits.daily } : {};

const when = edits.weekly ?? edits.daily ?? "unscheduled";
const slug = (edits.title ?? "themed").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "data", "themed");
const dir = path.join(root, `${when}-${slug}`);
fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(dir, "puzzle.ipuz"), JSON.stringify(ipuz, null, 2));
fs.writeFileSync(path.join(dir, "preview.html"), previewHtml(ipuz));
console.log(`Saved ${path.relative(process.cwd(), dir)}/puzzle.ipuz`);
