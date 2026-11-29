// Builds data/wordlist.txt ("WORD;SCORE" per line), the list the grid filler uses.
//
// Usage: node scripts/build-wordlist.mjs <path-to-extracted-scowl-dir>
//
// Needs data/dictionary.tsv and data/us-frequency.tsv first
// (scripts/build-dictionary.mjs and scripts/build-frequencies.mjs).
//
// Which words: everything in SCOWL (a spell-checker word list that includes
// plurals and verb forms; license allows commercial use) plus every single
// word in the dictionary.
//
// Score (0-60, higher = more familiar, used to prefer familiar fill):
//   based on US usage frequency: Zipf 5+ -> 60, 4 -> 45, 3 -> 30, 2 -> 15
//   -25 if not in the dictionary (even as a plural or verb form), unless it's
//       a very common function word WordNet leaves out (OUR, INTO)
//   -5 for proper nouns (names and places), which are fine but shouldn't dominate
//   -10 for abbreviations, so real words are preferred
//
// Abbreviations: SCOWL grades abbreviations by how common they are. Those at
// its common levels (50 and below: FBI, NASA, ASAP, ATM) that also have US
// frequency Zipf 3+ are kept and listed in data/abbreviations.txt, so the clue
// writer can signal them and the generator can cap how many a puzzle uses.
// Rarer abbreviations are excluded entirely, even if a dictionary lists them.
// The same WORD;SCORE format constructors share, so any list can be swapped in.

import fs from "node:fs";
import path from "node:path";
import { Lexicon, KNOWN_WITHOUT_DICTIONARY } from "../src/lexicon.js";

const scowlDir = process.argv[2];
if (!scowlDir) {
  console.error("Usage: node scripts/build-wordlist.mjs <scowl-dir>");
  process.exit(1);
}
const finalDir = path.join(scowlDir, "final");
const lex = new Lexicon();
if (!lex.freq.size || !lex.dict.size) {
  console.error("Build data/dictionary.tsv and data/us-frequency.tsv first.");
  process.exit(1);
}

const blocklist = new Set(
  fs
    .readFileSync(new URL("../data/blocklist.txt", import.meta.url), "utf8")
    .split("\n")
    .map((l) => l.trim().toUpperCase())
    .filter((l) => l && !l.startsWith("#")),
);

const ABBREV_MAX_LEVEL = 50;
const ABBREV_MIN_ZIPF = 3;
const commonAbbrevs = new Set();
const rareAbbrevs = new Set();
for (const file of fs.readdirSync(finalDir)) {
  const m = file.match(/^(english|american)-abbreviations\.(\d+)$/);
  if (!m) continue;
  for (const line of fs.readFileSync(path.join(finalDir, file), "latin1").split("\n")) {
    const a = line.trim();
    if (!/^[A-Za-z]{3,15}$/.test(a)) continue; // skips possessives (FBI's)
    (Number(m[2]) <= ABBREV_MAX_LEVEL ? commonAbbrevs : rareAbbrevs).add(a.toUpperCase());
  }
}
for (const a of commonAbbrevs) rareAbbrevs.delete(a);

// A few function-word lookalikes SCOWL files under abbreviations; treat as words.
// Likewise names and words it lists that solvers know as words.
for (const w of ["CUM", "SEC", "PEND", "ACT", "COLA", "APP", "STAT", "TRANS", "FEM", "DAN", "SAM", "PHIL", "VIC", "IDA", "CAL", "DEL"]) commonAbbrevs.delete(w);

const candidates = new Map(); // WORD -> isProper (from SCOWL capitalization)
const wordnetOnly = new Set(); // words only the dictionary has (often technical)
function add(word, proper, ordinary = false) {
  if (!/^[A-Za-z]+$/.test(word)) return; // no apostrophes, hyphens, accents
  if (/^[A-Z]{2,}$/.test(word) || /[a-z][A-Z]/.test(word)) return; // no acronyms (CSS) or oddities (iPod)
  const w = word.toUpperCase();
  if (w.length < 3 || w.length > 15 || blocklist.has(w)) return;
  // SCOWL also lists some everyday words as rare abbreviations (ORE for Oregon,
  // OAK, GEM, SLED): only drop those that aren't ordinary words in their own
  // right (listed as words at a common level, or common in US usage).
  if (rareAbbrevs.has(w) && !ordinary && lex.zipf(w) < 3.5) return;
  if (/^[IVX]+$/.test(w)) return; // Roman numerals (III, XIV) from book counts
  candidates.set(w, (candidates.get(w) ?? true) && proper);
}

for (const file of fs.readdirSync(finalDir)) {
  const m = file.match(/^(english|american)-(words|upper|proper-names)\.(\d+)$/);
  if (!m || Number(m[3]) > 70) continue;
  const text = fs.readFileSync(path.join(finalDir, file), "latin1");
  const ordinary = m[2] === "words" && Number(m[3]) <= 50;
  for (const line of text.split("\n")) add(line.trim(), m[2] !== "words", ordinary);
}
const inScowlWords = new Set(candidates.keys());
const phrases = new Set(); // two-word phrases (ICECREAM = "ice cream")
for (const [w, e] of lex.dict) {
  if (e.base) continue;
  if (e.phrase) {
    if (candidates.has(w) || blocklist.has(w) || w.length < 4 || w.length > 15) continue;
    // A phrase containing any blocked word is blocked too ("anal sex").
    if (e.phrase.split(" ").some((t) => blocklist.has(t.toUpperCase()))) continue;
    phrases.add(w);
    candidates.set(w, e.proper);
    continue;
  }
  if (!candidates.has(w)) wordnetOnly.add(w);
  add(e.proper ? w[0] + w.slice(1).toLowerCase() : w.toLowerCase(), e.proper);
}
const abbrevs = [];
for (const a of commonAbbrevs) {
  // ERA, SUN, WED, BASIC are also ordinary words or names: keep them as words.
  // (The dictionary alone doesn't count: it lists MRS and ETC as entries.)
  if (inScowlWords.has(a)) continue;
  if (blocklist.has(a) || /^[IVX]+$/.test(a) || a.length > 15) continue;
  if (lex.zipf(a) < ABBREV_MIN_ZIPF) continue;
  candidates.set(a, false);
  wordnetOnly.delete(a);
  abbrevs.push(a);
}
// Month abbreviations are kept as everyday words above; mark them as
// abbreviations so their clues say so ("Spring mo.").
for (const a of ["JAN", "FEB", "APR", "AUG", "SEPT", "OCT", "NOV", "DEC"]) if (candidates.has(a) && !abbrevs.includes(a)) abbrevs.push(a);
const abbrevSet = new Set(abbrevs);

const MIN_SCORE = 5;
const PHRASE_MIN_ZIPF = 2.0;
const PHRASE_BONUS = 0.5; // in Zipf units
// Phrases with a little word (MOON ON, CLOSE TO) often show up side by side in
// sentences without being a phrase at all, which inflates their counts. They
// must be clearly common to make the list; all-little-word ones (AND SO) never do.
const LITTLE_WORDS = new Set("a an the of on in up out off to at by for with as it down over away back about into onto from is be so and or".split(" "));
const LITTLE_WORD_PENALTY = 1.0; // in Zipf units
const rows = [];
for (const [w, scowlProper] of candidates) {
  const z = lex.zipf(w);
  if (phrases.has(w)) {
    // Phrases need US usage data, and get a small bonus: familiar phrases
    // (ICE CREAM, ON TIME) make livelier long answers than rare single words.
    const tokens = lex.dict.get(w).phrase.split(" ");
    const little = tokens.filter((t) => LITTLE_WORDS.has(t)).length;
    if (little === tokens.length) continue;
    const pz = little ? z - LITTLE_WORD_PENALTY : z;
    if (pz < PHRASE_MIN_ZIPF) continue;
    let ps = Math.max(0, Math.min(60, (pz - 1 + PHRASE_BONUS) * 15));
    if (lex.dict.get(w)?.proper) ps -= 5;
    ps = Math.round(ps);
    if (ps >= MIN_SCORE) rows.push([w, ps]);
    continue;
  }
  // Dictionary-only words are often technical (RNASE); require them to be fairly common.
  if (wordnetOnly.has(w) && z < 3.5) continue;
  let score = Math.max(0, Math.min(60, (z - 1) * 15));
  const entry = lex.lookup(w);
  // Forms of blocked words are blocked too (SEXED, SEXES).
  if (entry?.inflectionOf && blocklist.has(entry.inflectionOf)) continue;
  if (abbrevSet.has(w)) score -= 10;
  else if (!entry && z < KNOWN_WITHOUT_DICTIONARY) score -= 25;
  const proper = entry ? entry.proper : scowlProper;
  if (proper) score -= 5;
  score = Math.round(score);
  if (score >= MIN_SCORE) rows.push([w, score]);
}
rows.sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
fs.writeFileSync(new URL("../data/wordlist.txt", import.meta.url), rows.map(([w, s]) => `${w};${s}`).join("\n") + "\n");
const kept = new Set(rows.map(([w]) => w));
fs.writeFileSync(
  new URL("../data/abbreviations.txt", import.meta.url),
  "# Common abbreviations allowed in grids (from SCOWL). Clues must signal them.\n" +
    abbrevs.filter((a) => kept.has(a)).sort().join("\n") + "\n",
);
fs.copyFileSync(path.join(scowlDir, "Copyright"), new URL("../data/SCOWL-LICENSE.txt", import.meta.url));
console.log(
  `Wrote ${rows.length} entries to data/wordlist.txt (${abbrevs.filter((a) => kept.has(a)).length} abbreviations, ${rows.filter(([w]) => phrases.has(w)).length} phrases)`,
);
