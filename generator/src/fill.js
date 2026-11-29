// Fills a grid layout with words from a WordList.
//
// Backtracking search with two standard tricks:
//   - always fill the slot with the fewest possible words next
//   - after placing a word, check every crossing slot still has a fit
// Word choice favors higher-scoring (more familiar) words, with some
// randomness so each run produces a different puzzle.

import { findSlots } from "./grid.js";

class Timeout extends Error {}

/**
 * @param {Array<Array<string|null>>} layout grid with "#" for black squares; letters are kept
 * @param {import("./wordlist.js").WordList} words
 * @param {object} opts
 * @param {() => number} opts.rng random number generator in [0, 1)
 * @param {string[]} [opts.include] words that must appear in the grid
 * @param {number} [opts.timeLimitMs]
 * @param {number} [opts.jitter] how much randomness to add to word scores
 * @param {number|null} [opts.target] word score to aim for (null: the most familiar words)
 * @param {number} [opts.maxCandidates] how many words to try per slot
 * @returns {{grid: string[][], slots: object[]} | null}
 */
export function fillGrid(layout, words, { rng, include = [], banned = new Set(), timeLimitMs = 5000, jitter = 20, target = null, maxCandidates = 60 } = {}) {
  const grid = layout.map((row) => row.slice());
  const { slots } = findSlots(grid);
  const deadline = Date.now() + timeLimitMs;

  // cell -> indexes of the slots through it
  const cellSlots = new Map();
  slots.forEach((s, i) =>
    s.cells.forEach(([r, c]) => {
      const k = r * 100 + c;
      if (!cellSlots.has(k)) cellSlots.set(k, []);
      cellSlots.get(k).push(i);
    }),
  );

  const pattern = (s) => s.cells.map(([r, c]) => grid[r][c]);
  const isComplete = (s) => s.cells.every(([r, c]) => grid[r][c]);
  const wordOf = (s) => s.cells.map(([r, c]) => grid[r][c]).join("");
  // Words already in the grid. Banned words start here so they're never placed
  // (count() can still see them, which only makes the search slightly optimistic).
  const used = new Set([...banned].map((w) => w.toUpperCase()));

  // Put required words in first, each in a random slot of the right length.
  for (const raw of include) {
    const w = raw.toUpperCase().replace(/[^A-Z]/g, "");
    const options = slots.filter(
      (s) => s.cells.length === w.length && pattern(s).every((ch, i) => !ch || ch === w[i]),
    );
    if (!options.length) return null;
    const s = options[Math.floor(rng() * options.length)];
    s.cells.forEach(([r, c], i) => (grid[r][c] = w[i]));
    used.add(w);
  }
  // Pre-filled slots must be real words (or required words).
  for (const s of slots) {
    if (isComplete(s)) {
      const w = wordOf(s);
      if (!words.has(w) && !used.has(w)) return null;
      used.add(w);
    }
  }

  function place(s, w) {
    const changed = [];
    s.cells.forEach(([r, c], i) => {
      if (!grid[r][c]) {
        grid[r][c] = w[i];
        changed.push([r, c]);
      }
    });
    return changed;
  }

  function solve() {
    if (Date.now() > deadline) throw new Timeout();
    // Pick the open slot with the fewest options.
    let best = null;
    let bestCount = Infinity;
    for (const s of slots) {
      if (isComplete(s)) continue;
      const n = words.count(pattern(s));
      if (n < bestCount) {
        best = s;
        bestCount = n;
        if (n === 0) return false;
      }
    }
    if (!best) return true; // every slot filled

    const candidates = words
      .matches(pattern(best))
      .filter((m) => !used.has(m.word))
      .map((m) => ({ word: m.word, key: (target == null ? m.score : -Math.abs(m.score - target)) - m.penalty + rng() * jitter }))
      .sort((a, b) => b.key - a.key)
      .slice(0, maxCandidates);

    for (const { word } of candidates) {
      const changed = place(best, word);
      used.add(word);
      const alsoUsed = [];
      let ok = true;
      // Check each crossing slot touched by a new letter.
      const touched = new Set();
      for (const [r, c] of changed) for (const i of cellSlots.get(r * 100 + c)) touched.add(i);
      for (const i of touched) {
        const s = slots[i];
        if (s === best) continue;
        if (isComplete(s)) {
          const w = wordOf(s);
          if (used.has(w) || !words.has(w)) { ok = false; break; }
          used.add(w);
          alsoUsed.push(w);
        } else if (words.count(pattern(s)) === 0) {
          ok = false;
          break;
        }
      }
      if (ok && solve()) return true;
      for (const w of alsoUsed) used.delete(w);
      used.delete(word);
      for (const [r, c] of changed) grid[r][c] = null;
    }
    return false;
  }

  try {
    if (!solve()) return null;
  } catch (e) {
    if (e instanceof Timeout) return null;
    throw e;
  }
  return { grid, slots: slots.map((s) => ({ ...s, answer: wordOf(s) })) };
}
