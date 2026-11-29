// The clue bank: clues suited to the puzzle's level, hints, no repeats, and
// family-friendly content. (No database needed.)
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { ClueBank } from "../generator/src/cluebank.js";

const bank = new ClueBank();
const slots = (...answers) => answers.map((answer, i) => ({ answer, id: `${i + 1}A` }));

test("the bank is big enough to test with", () => {
  assert.ok(bank.size > 150000, `only ${bank.size} clues`);
  for (const w of ["OAK", "ORE", "ERA", "AREA", "ALOE", "ACE", "SOLAR", "MEDAL", "PARTIES", "NASA"]) assert.ok(bank.has(w), `${w} has clues`);
});

test("easy puzzles get easy clues, hard puzzles hard ones", () => {
  const easy = bank.cluesFor(slots("ACE", "ERA", "OAK"), "easy");
  const hard = bank.cluesFor(slots("ACE", "ERA", "OAK"), "hard");
  assert.equal(easy.get("1A").clue, "Card that can be high or low");
  assert.equal(easy.get("1A").clueDifficulty, 1);
  assert.equal(hard.get("1A").clue, "Pass with flying colors");
  assert.equal(hard.get("1A").clueDifficulty, 3);
  // Hints are other clues for the same answer, easiest first.
  const hints = hard.get("1A").alternates;
  assert.ok(hints.length >= 2 && !hints.includes("Pass with flying colors"));
});

test("no clue is used twice in a puzzle, and clues never contain the answer", () => {
  const out = bank.cluesFor(slots("EVE", "EVENING", "NIGHT", "DARK"), "medium");
  const clues = [...out.values()].map((c) => c.clue.toLowerCase());
  assert.equal(new Set(clues).size, clues.length);
  for (const line of fs.readFileSync(new URL("../generator/data/clue-bank.tsv", import.meta.url), "utf8").split("\n").slice(3, 20000)) {
    const [answer, , source, clue] = line.split("\t");
    if (!clue || source === "curated" || answer.length < 4) continue;
    assert.ok(!clue.toUpperCase().replace(/[^A-Z]/g, "").includes(answer), `${answer}: ${clue}`);
  }
});

test("family-friendly: adult answers never get clues, adult meanings give no clues", () => {
  for (const w of ["PUSSY", "COITION", "FLOOZY", "TOKE", "PRIVATEPARTS"]) assert.ok(!bank.has(w), `${w} should have no clues`);
  const coke = bank.clues.get("COKE").map((c) => c.clue);
  assert.ok(coke.some((c) => /fuel|cola/i.test(c)));
  assert.ok(!coke.some((c) => /cocaine|blow|snow/i.test(c)), coke.join(" | "));
  const all = fs.readFileSync(new URL("../generator/data/clue-bank.tsv", import.meta.url), "utf8");
  for (const word of ["genitals", "intercourse", "prostitute", "cocaine", "marijuana", "obscene"]) {
    assert.ok(!new RegExp(`\\b${word}\\b`, "i").test(all), `"${word}" appears in the bank`);
  }
});

test("abbreviations are signaled", () => {
  for (const w of ["APR", "NASA", "IRS", "RNA"]) {
    for (const c of bank.clues.get(w)) assert.match(c.clue, /mo\.|abbr|for short|briefly/i, `${w}: ${c.clue}`);
  }
});
