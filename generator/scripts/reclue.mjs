// Re-picks the clues of finished puzzles from the clue bank, keeping their
// grids: for after new clues are written for a puzzle's words (the bank grows
// as puzzles are made). Same rules as generating: the level's difficulty, no
// clue twice, at most one "Kind of ...", hints from the other clues.
//
//   node scripts/reclue.mjs <puzzle.ipuz or folder> ...
import fs from "node:fs";
import path from "node:path";
import { ClueBank } from "../src/cluebank.js";

// The generator's seeded random numbers, so a re-clue is repeatable.
function mulberry32(a) {
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const files = process.argv.slice(2).flatMap((p) =>
  fs.statSync(p).isDirectory()
    ? fs.readdirSync(p, { recursive: true }).filter((f) => f.endsWith(".ipuz")).map((f) => path.join(p, f))
    : [p],
);
if (!files.length) {
  console.error("Usage: node scripts/reclue.mjs <puzzle.ipuz or folder> ...");
  process.exit(1);
}
const bank = new ClueBank();
for (const file of files) {
  const raw = fs.readFileSync(file, "utf8");
  const ipuz = JSON.parse(raw);
  const editor = (ipuz["org.crossword-generator:editor"] ??= {});
  const notes = (editor.notes ??= {});
  const level = (editor.clueDifficulty ??= {});
  const slots = [];
  for (const dir of ["Across", "Down"]) for (const c of ipuz.clues[dir]) slots.push({ answer: c.answer, id: `${c.number}${dir[0]}`, c });
  const picked = bank.cluesFor(slots, ipuz.difficulty, mulberry32(editor.seed ?? 1));
  let changed = 0;
  for (const s of slots) {
    const p = picked.get(s.id);
    if (!p) continue;
    if (p.clue !== s.c.clue) changed++;
    s.c.clue = p.clue;
    notes[s.id] = { ...(notes[s.id] ?? {}), alternates: [...p.alternates, `Starts with ${s.answer[0]}`] };
    level[s.id] = p.clueDifficulty;
  }
  fs.writeFileSync(file, JSON.stringify(ipuz, null, raw.includes("\n  ") ? 2 : 0) + "\n");
  console.log(`${path.basename(path.dirname(file))}: ${changed} of ${slots.length} clues changed`);
}
