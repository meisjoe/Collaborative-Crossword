// Adds the number of words to each clue of puzzles loaded before word counts
// existed ("(2 words)" after a phrase's clue). Safe to run again: puzzles
// already done are skipped. npm run local runs it each time.
//
//   node scripts/add-word-counts.mjs

import path from "node:path";
import { fileURLToPath } from "node:url";
import { serviceClient } from "./load-puzzles.mjs";
import { wordLengths } from "../generator/src/enumeration.js";

export async function addWordCounts(db) {
  let updated = 0;
  for (let from = 0; ; from += 500) {
    const { data, error } = await db.from("puzzles").select("id, size, clues, puzzle_solutions(solution)").order("created_at").range(from, from + 499);
    if (error) throw error;
    for (const p of data) {
      const all = [...(p.clues.across ?? []), ...(p.clues.down ?? [])];
      if (all.every((c) => typeof c.words === "number")) continue;
      const sol = p.puzzle_solutions?.solution ?? (Array.isArray(p.puzzle_solutions) ? p.puzzle_solutions[0]?.solution : null);
      if (!sol) continue;
      const answer = (c) => (c.cells ?? []).map(([r, col]) => sol[r * p.size + col]).join("");
      const mark = (list) => (list ?? []).map((c) => ({ ...c, words: wordLengths(answer(c))?.length ?? 1 }));
      const clues = { ...p.clues, across: mark(p.clues.across), down: mark(p.clues.down) };
      const { error: e2 } = await db.from("puzzles").update({ clues }).eq("id", p.id);
      if (e2) throw e2;
      updated++;
    }
    if (data.length < 500) break;
  }
  return updated;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  console.log(`Word counts added to ${await addWordCounts(serviceClient())} puzzle(s)`);
}
