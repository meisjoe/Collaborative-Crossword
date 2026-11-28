// Export to .ipuz (http://ipuz.org), an open JSON crossword format that
// most crossword apps and libraries can read.

import { findSlots } from "./grid.js";
import { slotId } from "./clues.js";

/**
 * @param {string[][]} grid filled grid ("#" for black)
 * @param {Map<string, {clue:string, alternates?:string[], problem?:string}>} clues keyed by slot id
 * @param {object} meta title, author, copyright, notes, difficulty, theme, seed
 */
export function toIpuz(grid, clues, meta = {}) {
  const n = grid.length;
  const { slots, numbers } = findSlots(grid);
  const clueList = (dir) =>
    slots
      .filter((s) => s.dir === dir)
      .map((s) => {
        const c = clues.get(slotId(s));
        return {
          number: s.number,
          clue: c?.clue ?? "",
          answer: s.cells.map(([r, c2]) => grid[r][c2]).join(""),
          cells: s.cells.map(([r, c2]) => [c2 + 1, r + 1]), // ipuz cells are [column, row], 1-based
        };
      });
  const editorNotes = {};
  const clueDifficulty = {};
  for (const s of slots) {
    const c = clues.get(slotId(s));
    if (c?.clueDifficulty) clueDifficulty[slotId(s)] = c.clueDifficulty;
  }
  for (const s of slots) {
    const c = clues.get(slotId(s));
    if (c && (c.alternates?.length || (c.problem && c.problem !== "none"))) {
      editorNotes[slotId(s)] = { alternates: c.alternates ?? [], problem: c.problem ?? "none" };
    }
  }
  return {
    version: "http://ipuz.org/v2",
    kind: ["http://ipuz.org/crossword#1"],
    title: meta.title ?? "Untitled",
    author: meta.author ?? "",
    copyright: meta.copyright ?? "",
    notes: meta.notes ?? "",
    difficulty: meta.difficulty ?? "",
    origin: "crossword-generator",
    block: "#",
    empty: 0,
    dimensions: { width: n, height: n },
    puzzle: grid.map((row, r) => row.map((ch, c) => (ch === "#" ? "#" : numbers[r][c] || 0))),
    solution: grid.map((row) => row.map((ch) => ch)),
    clues: { Across: clueList("across"), Down: clueList("down") },
    // Extension data for the editor (not shown to solvers).
    "org.crossword-generator:editor": {
      theme: meta.theme ?? null,
      vocabulary: meta.vocabulary
        ? {
            rating: meta.vocabulary.rating,
            averageZipf: meta.vocabulary.averageZipf,
            counts: meta.vocabulary.counts,
            words: Object.fromEntries(
              meta.vocabulary.words.map((w) => [w.answer, { zipf: w.zipf, tier: w.tier, inDictionary: w.inDictionary, abbreviation: w.abbreviation }]),
            ),
          }
        : null,
      seed: meta.seed ?? null,
      generatedAt: new Date().toISOString(),
      notes: editorNotes,
      // How hard each clue is to solve, 1-3 (used for leaderboard points).
      clueDifficulty,
    },
  };
}
