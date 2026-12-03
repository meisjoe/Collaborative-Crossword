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
  // (A fixed random source: the suited level, first clue there. Normally it varies.)
  const easy = bank.cluesFor(slots("ACE", "ERA", "OAK"), "easy", () => 0);
  const hard = bank.cluesFor(slots("ACE", "ERA", "OAK"), "hard", () => 0);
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

test("automatic clues never give part of the answer away, and bare blanks are dropped", async () => {
  const { givesAway, thinBlank } = await import("../generator/src/cluebank.js");
  assert.equal(givesAway("NAMEPLATE", "Kind of plate", "wordnet-category"), true);
  assert.equal(givesAway("TYPESET", "Set", "wordnet-synonym"), true);
  assert.equal(givesAway("BEEFCATTLE", "Kind of cattle", "wordnet-category"), true);
  assert.equal(givesAway("SOCKET", "Kind of wrench", "claude"), false, "written clues are checked when written");
  assert.equal(thinBlank("___ area", "phrase-blank"), true);
  assert.equal(thinBlank("State of the ___", "phrase-blank"), false);
  assert.equal(thinBlank("Rio ___", "claude"), false, "written blanks are chosen as common phrases");
});

test("at most one 'Kind of' clue a puzzle when anything else will do; clues vary between puzzles", async () => {
  const { ClueBank } = await import("../generator/src/cluebank.js");
  const fs = await import("node:fs");
  const os = await import("node:os");
  const path = await import("node:path");
  const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "bank-")), "bank.tsv");
  fs.writeFileSync(f, [
    "OAK\t2\twordnet-category\tKind of tree", "OAK\t1\twordnet-definition\tHard durable wood",
    "ELM\t2\twordnet-category\tKind of shade tree", "ELM\t1\twordnet-definition\tTree with toothed leaves",
    "ASH\t2\twordnet-category\tKind of hardwood", "ASH\t2\twordnet-synonym\tCinders",
    "CAT\t1\tclaude\tPurring pet", "CAT\t1\tclaude\tWhiskered house pet", "CAT\t2\tclaude\tMouser",
  ].join("\n"));
  const bank = new ClueBank(f);
  const slots = ["OAK", "ELM", "ASH"].map((answer) => ({ answer, id: answer }));
  const picked = bank.cluesFor(slots, "medium");
  const kinds = [...picked.values()].filter((c) => /^kind of/i.test(c.clue));
  assert.equal(kinds.length, 1, [...picked.values()].map((c) => c.clue).join(", "));
  assert.equal(bank.onlyCategory("OAK"), true);
  assert.equal(bank.onlyCategory("ASH"), false);
  const seen = new Set();
  for (let i = 0; i < 40; i++) seen.add(bank.cluesFor([{ answer: "CAT", id: "c" }], "easy").get("c").clue);
  assert.ok(seen.size >= 2, "a word that comes back gets different clues");
});
