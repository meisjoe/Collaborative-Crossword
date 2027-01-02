// Letter game puzzles: 7 different letters; find every common word of 4 to 7
// letters that uses only those letters (a letter may repeat in a word).
// No required letter. Less common real words count as bonus words.
//
//   node generator/letter-game.mjs [--count 6] [--seed 42] [--min 20] [--max 40] [--json out.json]
//
// "Common": a real (non-proper) dictionary word with a Zipf frequency of at
// least COMMON (about once per 300,000 words in books); bonus words: at least
// BONUS. Words on the crossword exclude, block, adult and abbreviation lists
// never count.

import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const DATA = join(dirname(fileURLToPath(import.meta.url)), "data");
const args = process.argv.slice(2);
const opt = (name, def) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : def;
};
// Short words need to be more common: the odd ones are mostly short.
export const COMMON = { 4: 3.45, 5: 3.35, 6: 3.2, 7: 3.2 };
export const BONUS = 2.6;
// A word whose every meaning is one of these is a name, not an everyday word.
const NAME_SENSE = /\b(republic|city|town|river|estuary|state in|country|capital|island|region|province|writer|poet|novelist|composer|actor|actress|comedian|comedienne|singer|painter|philosopher|statesman|born|unit of money|monetary unit|coin|currency|search engine|trademark|brand|goddess|god of|king of|queen of|language)\b/i;
const lines = (f) => readFileSync(join(DATA, f), "utf8").split("\n").filter((l) => l && !l.startsWith("#"));

/** word -> { zipf, everyday }, for words 4 to 7 letters long that are allowed in the game. */
export function loadWords() {
  const banned = new Set();
  for (const f of ["exclude.txt", "blocklist.txt", "adult-words.txt", "abbreviations.txt"])
    for (const l of lines(f)) banned.add(l.trim().split(/[;\t ]/)[0].toUpperCase());
  // Real words that aren't names: in the dictionary as a non-proper entry.
  const hardBanned = new Set(banned);
  for (const l of lines("letter-game-exclude.txt")) banned.add(l.trim().toUpperCase());
  const real = new Set(), everyday = new Set();
  for (const l of lines("dictionary.tsv")) {
    const [word, , , proper, defs = "", phrase] = l.split("\t");
    if (proper !== "0" || phrase === "1" || !/^[A-Z]{4,7}$/.test(word)) continue;
    real.add(word);
    if (defs.split(" | ").some((d) => !NAME_SENSE.test(d))) everyday.add(word);
  }
  const zipf = new Map();
  for (const l of lines("us-frequency.tsv")) {
    const [word, , , z] = l.split("\t");
    if (!real.has(word) || hardBanned.has(word)) continue;
    // Names and banned words only ever count as bonus words (or not at all if banned by the crossword lists).
    zipf.set(word, { z: Number(z), everyday: everyday.has(word) && !banned.has(word) });
  }
  return zipf;
}

/** Every allowed word made only from these letters, split into required and bonus. */
export function wordsFor(letters, zipf) {
  const ok = new Set(letters);
  const common = [], bonus = [];
  for (const [w, { z, everyday }] of zipf) {
    if (z < BONUS || ![...w].every((c) => ok.has(c))) continue;
    if (everyday && z >= COMMON[w.length]) common.push(w);
    else if (everyday) bonus.push(w); // names and excluded words don't count at all
  }
  const order = (a, b) => a.length - b.length || a.localeCompare(b);
  return { common: common.sort(order), bonus: bonus.sort(order) };
}

/** Points: 1 for a 4-letter word, then one more per extra letter; +3 if it uses all 7 letters. */
export const points = (w, letters) => w.length - 3 + (new Set(w).size === letters.length ? 3 : 0);

// A small seeded random, so the same seed gives the same puzzles.
function rng(seed) {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32);
}

const VOWELS = "AEIOU";
// Letter weights roughly like English, minus the awkward ones.
const POOL = "EEEEEAAAAIIIIOOOOUURRRRTTTTNNNNLLLLSSSDDDCCCPPPMMMHHHGGGBBFFYYWKV";

export function makePuzzles({ count = 6, seed = 42, min = 20, max = 40 } = {}) {
  const zipf = loadWords();
  const rand = rng(seed);
  const found = [], seen = new Set();
  for (let tries = 0; found.length < count && tries < 200000; tries++) {
    const set = new Set();
    while (set.size < 7) set.add(POOL[Math.floor(rand() * POOL.length)]);
    const letters = [...set];
    const vowels = letters.filter((c) => VOWELS.includes(c)).length;
    if (vowels < 2 || vowels > 3) continue;
    const key = [...letters].sort().join("");
    if (seen.has(key)) continue;
    seen.add(key);
    const { common, bonus } = wordsFor(letters, zipf);
    if (common.length < min || common.length > max) continue;
    if (!common.some((w) => w.length >= 6)) continue; // something long to hunt for
    const total = common.reduce((n, w) => n + points(w, letters), 0);
    found.push({ letters: letters.sort(() => rand() - 0.5), common, bonus, total });
  }
  return found;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const puzzles = makePuzzles({ count: Number(opt("count", 6)), seed: Number(opt("seed", 42)), min: Number(opt("min", 20)), max: Number(opt("max", 40)) });
  for (const [i, p] of puzzles.entries()) {
    console.log(`\n#${i + 1}  ${p.letters.join(" ")}  — ${p.common.length} words, ${p.total} points${p.bonus.length ? `, ${p.bonus.length} bonus` : ""}`);
    console.log("  " + p.common.map((w) => w.toLowerCase()).join(", "));
    if (p.bonus.length) console.log("  bonus: " + p.bonus.map((w) => w.toLowerCase()).join(", "));
  }
  const out = opt("json");
  if (out) writeFileSync(out, JSON.stringify(puzzles, null, 2));
}
