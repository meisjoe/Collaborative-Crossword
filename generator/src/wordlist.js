// Loads a WORD;SCORE word list and indexes it for fast pattern lookups.
// For each word length we keep, per position and letter, a bitset of the
// words with that letter there. Finding the words that fit "C?T" is then an
// AND of two bitsets, which keeps the filler fast even on 15x15 grids.

import fs from "node:fs";

const A = 65;

export class WordList {
  /**
   * @param {string} file path to a WORD;SCORE list
   * @param {{minScore?: number, exclude?: Iterable<string>, avoid?: Iterable<string>, avoidPenalty?: number, penalties?: Map<string, number>}} opts
   *   avoid / penalties: words still allowed but ranked lower, so the filler uses
   *   them only when needed. The penalty is kept apart from the word's score, so
   *   it never moves a word toward a level's target familiarity.
   */
  constructor(file, { minScore = 0, exclude = [], avoid = [], avoidPenalty = 20, penalties = new Map() } = {}) {
    const excluded = new Set([...exclude].map((w) => w.toUpperCase()));
    const penalty = new Map([...penalties].map(([w, n]) => [w.toUpperCase(), n]));
    for (const w of avoid) penalty.set(w.toUpperCase(), Math.max(penalty.get(w.toUpperCase()) ?? 0, avoidPenalty));
    this.byLength = new Map(); // length -> { words, scores, bits, all }
    const buckets = new Map();
    for (const line of fs.readFileSync(file, "utf8").split("\n")) {
      const [raw, s] = line.split(";");
      if (!raw) continue;
      const word = raw.trim().toUpperCase();
      const score = s === undefined ? 50 : Number(s);
      if (!/^[A-Z]+$/.test(word) || score < minScore || excluded.has(word)) continue;
      if (!buckets.has(word.length)) buckets.set(word.length, new Map());
      const b = buckets.get(word.length);
      if (!b.has(word) || b.get(word) < score) b.set(word, score);
    }
    for (const [len, map] of buckets) {
      const words = [...map.keys()];
      const scores = Float64Array.from(words.map((w) => map.get(w)));
      const pens = Float64Array.from(words.map((w) => penalty.get(w) ?? 0));
      const n = words.length;
      const blocks = Math.ceil(n / 32);
      const bits = Array.from({ length: len }, () =>
        Array.from({ length: 26 }, () => new Uint32Array(blocks)),
      );
      words.forEach((w, i) => {
        for (let p = 0; p < len; p++) {
          bits[p][w.charCodeAt(p) - A][i >>> 5] |= 1 << (i & 31);
        }
      });
      const all = new Uint32Array(blocks).fill(0xffffffff);
      if (n % 32) all[blocks - 1] = (1 << (n % 32)) - 1 >>> 0;
      this.byLength.set(len, { words, scores, pens, bits, all, index: new Map(words.map((w, i) => [w, i])) });
    }
  }

  has(word) {
    return this.byLength.get(word.length)?.index.has(word) ?? false;
  }

  score(word) {
    const b = this.byLength.get(word.length);
    const i = b?.index.get(word);
    return i === undefined ? 0 : b.scores[i];
  }

  /** Bitset of words matching pattern (array of letters or null), or null if none of that length. */
  matchBits(pattern) {
    const b = this.byLength.get(pattern.length);
    if (!b) return null;
    let acc = null;
    for (let p = 0; p < pattern.length; p++) {
      const ch = pattern[p];
      if (!ch) continue;
      const bs = b.bits[p][ch.charCodeAt(0) - A];
      if (!acc) acc = bs.slice();
      else for (let k = 0; k < acc.length; k++) acc[k] &= bs[k];
    }
    return acc ?? b.all;
  }

  /** Number of words matching the pattern. */
  count(pattern) {
    const bits = this.matchBits(pattern);
    if (!bits) return 0;
    let c = 0;
    for (let k = 0; k < bits.length; k++) c += popcount(bits[k]);
    return c;
  }

  /** Words matching the pattern as [{word, score, penalty}]. */
  matches(pattern) {
    const b = this.byLength.get(pattern.length);
    const bits = this.matchBits(pattern);
    if (!bits) return [];
    const out = [];
    for (let k = 0; k < bits.length; k++) {
      let v = bits[k];
      while (v) {
        const low = v & -v;
        const i = (k << 5) + (31 - Math.clz32(low));
        out.push({ word: b.words[i], score: b.scores[i], penalty: b.pens[i] });
        v ^= low;
      }
    }
    return out;
  }
}

function popcount(v) {
  v = v - ((v >>> 1) & 0x55555555);
  v = (v & 0x33333333) + ((v >>> 2) & 0x33333333);
  return (((v + (v >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24;
}
