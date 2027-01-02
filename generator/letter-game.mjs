// Letter game puzzles: TILES (7) different letters; find every common word of
// 4 to 7 letters made from them, each letter used at most once per word.
// Plurals and other regular forms (-s, -es, -ed, -ing, -er, -est) count, and
// so do words with an apostrophe, typed without it (YOURE for you're).
// Every puzzle is built from a 7-letter word, so one word uses every tile.
// No required letter. Less common real words count as bonus words.
//
//   node generator/letter-game.mjs [--count 6] [--seed 42] [--min 20] [--max 70] [--json out.json]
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
export const TILES = 7;
export const COMMON = { 4: 3.25, 5: 3.15, 6: 3.05, 7: 3.0, 8: 2.95, 9: 2.9 };
export const BONUS = 2.6;
// A word whose every stored meaning describes one specific person, place,
// currency or brand ("a republic in...", "a city in Ohio", "(born in 1920)",
// "the basic unit of money in Peru") is a name, not an everyday word. Words
// like cent, urban or mayor mention such things without being names, so
// plain words like city, coin or poet don't count on their own.
const NAME_SENSE = /\b(republic|state in|province|novelist|composer|comedian|comedienne|philosopher|statesman|born|search engine|trademark|goddess|god of|king of|queen of)\b|^(an?|the) (\w+ ){0,2}(city|town|port|river|island|estuary|region|county|lake|mountain) (in|of|on|near) (\w+ )?[A-Z]|^(the )?(basic |fractional )?(unit of money|monetary unit) (in|of) [A-Z]/;
const lines = (f) => readFileSync(join(DATA, f), "utf8").split("\n").filter((l) => l && !l.startsWith("#"));

// Regular English forms of a dictionary word: plurals and -s forms, -ed and
// -ing for verbs, -er and -est for adjectives. Generous on purpose: a form
// only counts if it's in the frequency list, which rules out made-up ones.
const VOW = "AEIOU";
const sibilant = (w) => /(S|X|Z|CH|SH)$/.test(w);
const consY = (w) => /[^AEIOU]Y$/.test(w);
// Short consonant-vowel-consonant endings double before -ed/-ing/-er (stop -> stopped).
const doubles = (w) => /[^AEIOU][AEIOU][^AEIOUWXY]$/.test(w);
export function inflections(w, pos) {
  const out = new Set();
  const plural = () => {
    if (consY(w)) out.add(w.slice(0, -1) + "IES");
    else if (sibilant(w)) out.add(w + "ES");
    else out.add(w + "S");
    if (/O$/.test(w)) out.add(w + "ES");
  };
  if (pos.includes("noun")) plural();
  if (pos.includes("verb")) {
    plural();
    if (/IE$/.test(w)) out.add(w.slice(0, -2) + "YING");
    else if (/[^E]E$/.test(w)) out.add(w.slice(0, -1) + "ING");
    else out.add(w + "ING");
    if (/E$/.test(w)) out.add(w + "D");
    else if (consY(w)) out.add(w.slice(0, -1) + "IED");
    else out.add(w + "ED");
    if (doubles(w)) {
      const d = w + w.at(-1);
      out.add(d + "ED");
      out.add(d + "ING");
    }
  }
  if (pos.includes("adj")) {
    if (/E$/.test(w)) (out.add(w + "R"), out.add(w + "ST"));
    else if (consY(w)) (out.add(w.slice(0, -1) + "IER"), out.add(w.slice(0, -1) + "IEST"));
    else {
      out.add(w + "ER");
      out.add(w + "EST");
      if (doubles(w)) (out.add(w + w.at(-1) + "ER"), out.add(w + w.at(-1) + "EST"));
    }
  }
  out.delete(w);
  return [...out];
}

/** word -> { z (zipf), everyday, commonBase }, for words 4 to 9 letters long that are allowed in the game. */
export function loadWords() {
  const banned = new Set();
  for (const f of ["exclude.txt", "blocklist.txt", "adult-words.txt", "abbreviations.txt"])
    for (const l of lines(f)) banned.add(l.trim().split(/[;\t ]/)[0].toUpperCase());
  const hardBanned = new Set(banned);
  for (const l of lines("letter-game-exclude.txt")) banned.add(l.trim().toUpperCase());
  // Real words that aren't names: in the dictionary as a non-proper entry,
  // plus their regular forms (plurals, -s, -ed, -ing, -er, -est). A form is
  // everyday if its base word is, and banned if its base word is.
  const real = new Set(), everyday = new Set(), baseOf = new Map();
  const add = (w, isEveryday, base) => {
    if (!/^[A-Z]{4,9}$/.test(w)) return;
    real.add(w);
    if (isEveryday) everyday.add(w);
    if (base && !baseOf.has(w)) baseOf.set(w, base);
  };
  // Names in the dictionary: a made-up form that's really a name (OLIVER) doesn't count.
  const names = new Set();
  for (const l of lines("dictionary.tsv")) {
    const [word, , , proper] = l.split("\t");
    if (proper === "1") names.add(word);
  }
  for (const l of lines("dictionary.tsv")) {
    const [word, pos = "", , proper, defs = "", phrase] = l.split("\t");
    if (proper !== "0" || phrase === "1" || !/^[A-Z]{2,9}$/.test(word)) continue;
    const isEveryday = defs.split(" | ").some((d) => !NAME_SENSE.test(d)) && !banned.has(word);
    add(word, isEveryday);
    if (!hardBanned.has(word)) for (const f of inflections(word, pos)) if (!names.has(f)) add(f, isEveryday, word);
  }
  const freq = new Map();
  for (const l of lines("us-frequency.tsv")) {
    const [word, , , z] = l.split("\t");
    freq.set(word, Number(z));
  }
  const zipf = new Map();
  for (const [word, z] of freq) {
    if (!real.has(word) || hardBanned.has(word)) continue;
    // Names and banned words only ever count as bonus words (or not at all if banned by the crossword lists).
    // A regular form of a common word counts as common too (DIVES, because DIVE is).
    const base = baseOf.get(word);
    const commonBase = !!base && (freq.get(base) ?? 0) >= (COMMON[base.length] ?? COMMON[4]);
    zipf.set(word, { z, everyday: everyday.has(word) && !banned.has(word), commonBase });
  }
  // Words with an apostrophe (YOURE for you're): always everyday and required.
  for (const l of lines("letter-game-contractions.txt")) {
    const w = l.split("\t")[0].trim().toUpperCase();
    if (/^[A-Z]{4,9}$/.test(w)) zipf.set(w, { z: Math.max(zipf.get(w)?.z ?? 0, 9), everyday: true, commonBase: true });
  }
  return zipf;
}

/** True if w can be spelled with these tiles, each used at most once. */
export function fromTiles(w, letters) {
  const left = [...letters];
  for (const c of w) {
    const i = left.indexOf(c);
    if (i < 0) return false;
    left.splice(i, 1);
  }
  return true;
}

/** Every allowed word made from these tiles, split into required and bonus. */
export function wordsFor(letters, zipf) {
  const common = [], bonus = [];
  for (const [w, { z, everyday, commonBase }] of zipf) {
    if (z < BONUS || !fromTiles(w, letters)) continue;
    if (everyday && (z >= COMMON[w.length] || commonBase)) common.push(w);
    else if (everyday) bonus.push(w); // names and excluded words don't count at all
  }
  const order = (a, b) => a.length - b.length || a.localeCompare(b);
  return { common: common.sort(order), bonus: bonus.sort(order) };
}

/** Points: 1 for a 4-letter word, then one more per extra letter; +3 if it uses every tile. */
export const points = (w, letters) => w.length - 3 + (new Set(w).size === letters.length ? 3 : 0);

// A small seeded random, so the same seed gives the same puzzles (and their order).
function rng(seed) {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32);
}

export function makePuzzles({ count = 6, seed = 42, min = 20, max = 70 } = {}) {
  const zipf = loadWords();
  const rand = rng(seed);
  // Seeds: everyday words of TILES letters, all different.
  const seeds = [...zipf].filter(([w, v]) => w.length === TILES && new Set(w).size === TILES && v.everyday && v.z >= BONUS).map(([w]) => w).sort();
  for (let i = seeds.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [seeds[i], seeds[j]] = [seeds[j], seeds[i]];
  }
  const found = [], seen = new Set();
  for (const seedWord of seeds) {
    if (found.length >= count) break;
    const key = [...seedWord].sort().join("");
    if (seen.has(key)) continue; // anagrams make the same puzzle
    seen.add(key);
    const letters = [...seedWord];
    const { common, bonus } = wordsFor(letters, zipf);
    if (common.length < min || common.length > max) continue;
    const total = common.reduce((n, w) => n + points(w, letters), 0);
    found.push({ letters: letters.sort(() => rand() - 0.5), common, bonus, total });
  }
  return found;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const puzzles = makePuzzles({ count: Number(opt("count", 6)), seed: Number(opt("seed", 42)), min: Number(opt("min", 20)), max: Number(opt("max", 70)) });
  for (const [i, p] of puzzles.entries()) {
    console.log(`\n#${i + 1}  ${p.letters.join(" ")}  — ${p.common.length} words, ${p.total} points${p.bonus.length ? `, ${p.bonus.length} bonus` : ""}`);
    console.log("  " + p.common.map((w) => w.toLowerCase()).join(", "));
    if (p.bonus.length) console.log("  bonus: " + p.bonus.map((w) => w.toLowerCase()).join(", "));
  }
  const out = opt("json");
  if (out) writeFileSync(out, JSON.stringify(puzzles, null, 2));
}
