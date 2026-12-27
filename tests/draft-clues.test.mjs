// Generator drafts never reach players: the loader swaps a draft clue for a
// written one, drops draft hints, and refuses a word with no written clue.
import { test } from "node:test";
import assert from "node:assert/strict";
import { isDraftClue, readIpuz, findIpuz } from "../scripts/load-puzzles.mjs";

test("spots drafts", () => {
  for (const d of ["(clue needed)", "Small and light boat (form of _____)", "Trousers (usually plural)", "", "  "]) assert.ok(isDraftClue(d), d);
  for (const ok of ["Small boats for rivers", "Form of address", "___ Arbor, Michigan"]) assert.ok(!isDraftClue(ok), ok);
});

test("every puzzle file loads with written clues and no draft hints", () => {
  let n = 0;
  for (const d of ["data", "generator/puzzles"]) for (const f of findIpuz(d)) {
    const { puzzle, words } = readIpuz(f);
    for (const c of [...puzzle.clues.across, ...puzzle.clues.down]) assert.ok(!isDraftClue(c.clue), `${f} ${c.number}: ${c.clue}`);
    for (const w of words) for (const a of w.alt_clues) assert.ok(!isDraftClue(a), `${f} hint: ${a}`);
    n++;
  }
  assert.ok(n > 1000);
});
