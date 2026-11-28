// Dictionary + US usage frequency lookups.
//
//   - data/dictionary.tsv: Open English WordNet (is it a real word? what does it mean?)
//   - data/us-frequency.tsv: Google Books Ngrams, American English, 1980+ (how common is it?)
//
// Frequency is reported as a Zipf score: log10 of occurrences per billion
// words in American books. Rough guide: 7+ = THE, 5.5 = HOUSE, WATER;
// 3.5 = LETTUCE, TENOR; 2.9 = OBOE; 2.3 = EWER; 1.2 = ETUI.
// A word missing from the data scores 0.

import fs from "node:fs";

const dataDir = new URL("../data/", import.meta.url);

/**
 * WordNet leaves out function words (OUR, THE, INTO), so a very common word
 * missing from the dictionary still counts as a real word.
 */
export const KNOWN_WITHOUT_DICTIONARY = 4.5;

/** Familiarity tiers used for difficulty, from most to least familiar. */
export const TIERS = [
  { name: "very common", min: 4.5 },
  { name: "common", min: 3.25 },
  { name: "less common", min: 2.5 },
  { name: "rare", min: -Infinity },
];

export function tierOf(zipf) {
  return TIERS.find((t) => zipf >= t.min).name;
}

export class Lexicon {
  constructor() {
    this.freq = new Map();
    const freqFile = new URL("us-frequency.tsv", dataDir);
    if (fs.existsSync(freqFile)) {
      for (const line of fs.readFileSync(freqFile, "utf8").split("\n")) {
        if (!line || line.startsWith("#")) continue;
        const [w, , , zipf] = line.split("\t");
        this.freq.set(w, Number(zipf));
      }
    }
    // Two-word phrases ("ice cream"), keyed by how they're written in the grid (ICECREAM).
    this.phraseFreq = new Map();
    const phraseFile = new URL("us-phrase-frequency.tsv", dataDir);
    if (fs.existsSync(phraseFile)) {
      for (const line of fs.readFileSync(phraseFile, "utf8").split("\n")) {
        if (!line || line.startsWith("#")) continue;
        const [phrase, , , zipf] = line.split("\t");
        const key = phrase.replace(/ /g, "").toUpperCase();
        this.phraseFreq.set(key, Math.max(Number(zipf), this.phraseFreq.get(key) ?? -Infinity));
      }
    }
    this.abbreviations = new Set();
    const abbrFile = new URL("abbreviations.txt", dataDir);
    if (fs.existsSync(abbrFile)) {
      for (const line of fs.readFileSync(abbrFile, "utf8").split("\n")) {
        if (line && !line.startsWith("#")) this.abbreviations.add(line.trim());
      }
    }
    this.dict = new Map();
    const dictFile = new URL("dictionary.tsv", dataDir);
    if (fs.existsSync(dictFile)) {
      for (const line of fs.readFileSync(dictFile, "utf8").split("\n")) {
        if (!line || line.startsWith("#")) continue;
        const [w, pos, base, proper, defs, phrase] = line.split("\t");
        this.dict.set(w, {
          pos: pos ? pos.split(",") : [],
          base: base || null,
          proper: proper === "1",
          definitions: defs ? defs.split(" | ") : [],
          phrase: phrase || null,
        });
      }
    }
  }

  /** Is this a common abbreviation (NASA, ETC, ATM)? */
  isAbbreviation(word) {
    return this.abbreviations.has(word.toUpperCase());
  }

  /** Zipf frequency in US English (0 if never seen). */
  zipf(word) {
    const w = word.toUpperCase();
    const single = this.freq.get(w);
    const phrase = this.isPhrase(w) ? this.phraseFreq.get(w) : undefined;
    return Math.max(single ?? 0, phrase ?? 0);
  }

  /** Is this answer a dictionary phrase written without its space (ICECREAM)? */
  isPhrase(word) {
    return !!this.dict.get(word.toUpperCase())?.phrase;
  }

  /** "ice cream" for ICECREAM, or null. */
  phraseOf(word) {
    return this.dict.get(word.toUpperCase())?.phrase ?? null;
  }

  /**
   * Dictionary info for a word, following inflections back to the base word:
   * LEFTS -> LEFT (plural), STOPPED -> STOP, RAN -> RUN.
   * Returns null if neither the word nor a base form is in the dictionary.
   */
  lookup(word) {
    const w = word.toUpperCase();
    const direct = this.dict.get(w);
    if (direct && !direct.base) return { word: w, ...direct, inflectionOf: null };
    if (direct?.base) {
      const b = this.dict.get(direct.base);
      return { word: w, ...b, pos: direct.pos, inflectionOf: direct.base };
    }
    for (const { base, pos } of inflectionCandidates(w)) {
      const b = this.dict.get(base);
      if (b && !b.base && (!pos || b.pos.some((p) => pos.includes(p)))) {
        return { word: w, ...b, inflectionOf: base };
      }
    }
    return null;
  }
}

/** Possible base forms for a regularly inflected word, with the parts of speech that inflect that way. */
function inflectionCandidates(w) {
  const out = [];
  const add = (base, pos) => base.length >= 2 && out.push({ base, pos });
  const undouble = (s) => (/([B-DF-HJ-NP-TV-Z])\1$/.test(s) ? s.slice(0, -1) : null);
  if (w.endsWith("IES")) add(w.slice(0, -3) + "Y", ["noun", "verb"]);
  if (w.endsWith("ES")) add(w.slice(0, -2), ["noun", "verb"]);
  if (w.endsWith("S") && !w.endsWith("SS")) add(w.slice(0, -1), ["noun", "verb"]);
  for (const [suf, pos] of [["ED", ["verb"]], ["ING", ["verb"]], ["ER", ["adj"]], ["EST", ["adj"]]]) {
    if (!w.endsWith(suf)) continue;
    const stem = w.slice(0, -suf.length);
    add(stem, pos);
    add(stem + "E", pos);
    const u = undouble(stem);
    if (u) add(u, pos);
    if (stem.endsWith("I")) add(stem.slice(0, -1) + "Y", pos);
  }
  return out;
}
