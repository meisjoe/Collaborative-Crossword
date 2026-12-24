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
 * @param {boolean} [opts.lookahead] prefer words that leave their crossings the
 *   most options (slower per step, far fewer dead ends; needed for 21x21)
 * @param {boolean} [opts.backjump] on a dead end, jump back to the placement
 *   that caused it rather than the most recent one (needed for 21x21)
 * @returns {{grid: string[][], slots: object[]} | null}
 */
export function fillGrid(layout, words, { rng, include = [], banned = new Set(), timeLimitMs = 5000, jitter = 20, target = null, maxCandidates = 60, lookahead = false, backjump = false, stats = null } = {}) {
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
    // A slot already spelling the word (a themed puzzle's theme rows) wins.
    const exact = options.find((o) => pattern(o).every((ch, i) => ch === w[i]));
    const s = exact ?? options[Math.floor(rng() * options.length)];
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

  // Rank candidates by how many options their tightest crossing keeps
  // (dropping any that leave a crossing with none), blended with preference.
  const crossings = slots.map((s) => {
    const out = new Set();
    for (const [r, c] of s.cells) for (const i of cellSlots.get(r * 100 + c)) if (slots[i] !== s) out.add(i);
    return [...out];
  });
  function byRoomLeft(s, candidates) {
    const idx = slots.indexOf(s);
    const ranked = [];
    for (const cand of candidates) {
      const changed = place(s, cand.word);
      let room = Infinity;
      for (const i of crossings[idx]) {
        const x = slots[i];
        if (isComplete(x)) continue;
        room = Math.min(room, words.count(pattern(x)));
        if (room === 0) break;
      }
      for (const [r, c] of changed) grid[r][c] = null;
      if (room === 0) continue;
      ranked.push({ ...cand, key: cand.key + 6 * Math.log2(1 + Math.min(room, 4096)) });
    }
    return ranked.sort((a, b) => b.key - a.key);
  }

  // Which placement (by search depth) put each letter in; -1 = given.
  const setAt = new Map();
  const culprits = (s) => {
    const out = new Set();
    for (const [r, c] of s.cells) {
      const d = setAt.get(r * 100 + c);
      if (d !== undefined && d >= 0) out.add(d);
    }
    return out;
  };
  for (const [r, c] of slots.flatMap((s) => s.cells)) if (grid[r][c]) setAt.set(r * 100 + c, -1);

  // Returns true when the grid is full. Otherwise false, or with backjumping,
  // the set of earlier placements (by depth) that caused the dead end, so the
  // search can jump straight back to the latest of them instead of trying
  // every alternative in between (which is what stalls big grids).
  let depth = 0;
  function solve() {
    if (Date.now() > deadline) throw new Timeout();
    if (stats) {
      stats.nodes = (stats.nodes ?? 0) + 1;
      stats.maxDepth = Math.max(stats.maxDepth ?? 0, depth);
    }
    // Pick the open slot with the fewest options.
    let best = null;
    let bestCount = Infinity;
    for (const s of slots) {
      if (isComplete(s)) continue;
      const n = words.count(pattern(s));
      if (n < bestCount) {
        best = s;
        bestCount = n;
        if (n === 0) return backjump ? culprits(s) : false;
      }
    }
    if (!best) return true; // every slot filled

    let candidates = words
      .matches(pattern(best))
      .filter((m) => !used.has(m.word))
      .map((m) => ({ word: m.word, key: (target == null ? m.score : -Math.abs(m.score - target)) - m.penalty + rng() * jitter }))
      .sort((a, b) => b.key - a.key)
      .slice(0, maxCandidates);
    if (lookahead) candidates = byRoomLeft(best, candidates);

    const conflict = culprits(best); // the letters already in this slot limit its options
    for (const { word } of candidates) {
      const changed = place(best, word);
      for (const [r, c] of changed) setAt.set(r * 100 + c, depth);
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
          if (used.has(w) || !words.has(w)) {
            ok = false;
            for (const d of culprits(s)) if (d !== depth) conflict.add(d);
            break;
          }
          used.add(w);
          alsoUsed.push(w);
        } else if (words.count(pattern(s)) === 0) {
          ok = false;
          for (const d of culprits(s)) if (d !== depth) conflict.add(d);
          break;
        }
      }
      let result = false;
      if (ok) {
        depth++;
        result = solve();
        depth--;
      }
      if (result === true) return true;
      for (const w of alsoUsed) used.delete(w);
      used.delete(word);
      for (const [r, c] of changed) {
        grid[r][c] = null;
        setAt.delete(r * 100 + c);
      }
      if (backjump && result instanceof Set) {
        // The dead end below didn't involve this placement: changing it won't help.
        if (!result.has(depth)) return result;
        for (const d of result) if (d !== depth) conflict.add(d);
      }
    }
    return backjump ? conflict : false;
  }

  try {
    if (solve() !== true) return null;
  } catch (e) {
    if (e instanceof Timeout) return null;
    throw e;
  }
  return { grid, slots: slots.map((s) => ({ ...s, answer: wordOf(s) })) };
}
