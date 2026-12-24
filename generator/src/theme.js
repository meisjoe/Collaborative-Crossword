// Layouts for themed puzzles: the theme answers (long phrases) go in across
// rows placed symmetrically, then black squares are added around them as in
// randomLayout. Only the theme rows may hold words longer than maxWordLength,
// so the filler can only put the theme answers there.

import { emptyGrid, whiteConnected, runsThrough, findSlots } from "./grid.js";

/** Which rows hold the theme answers, for 1-5 answers in a 15x15 (or other odd) grid. */
export function themeRows(size, count) {
  const mid = (size - 1) / 2;
  const rows = {
    1: [mid],
    2: [3, size - 4],
    3: [3, mid, size - 4],
    4: [2, 5, size - 6, size - 3],
    5: [1, 4, mid, size - 5, size - 2],
  }[count];
  if (!rows) throw new Error("A themed puzzle takes 1 to 5 theme answers");
  return rows;
}

/**
 * Put theme answers in rows: pairs of answers in mirrored rows must be the same
 * length; a lone middle answer must have odd length (so it can sit centered).
 * Returns [{ answer, row, col }] or throws with what doesn't fit.
 */
export function arrangeTheme(size, answers, rng = Math.random) {
  const list = answers.map((a) => a.toUpperCase().replace(/[^A-Z]/g, ""));
  for (const a of list) if (a.length < 3 || a.length > size) throw new Error(`${a} must be 3 to ${size} letters`);
  const rows = themeRows(size, list.length);
  const placed = [];
  const left = [...list];
  // Pair up equal lengths for the mirrored rows, longest first.
  const pairs = rows.filter((r) => r < size - 1 - r);
  for (const r of pairs) {
    left.sort((x, y) => y.length - x.length);
    const i = left.findIndex((a, k) => left.findIndex((b, j) => j !== k && b.length === a.length) >= 0);
    if (i < 0) throw new Error(`Theme answers need to pair up by length (got ${list.map((a) => `${a} ${a.length}`).join(", ")})`);
    const a = left.splice(i, 1)[0];
    const b = left.splice(left.findIndex((x) => x.length === a.length), 1)[0];
    // Flush left or right (keeping at least 3 squares on the other side), mirrored.
    const starts = [0, size - a.length].filter((s) => s === 0 ? size - a.length === 0 || size - a.length - 1 >= 3 : s - 1 >= 3);
    if (!starts.length) throw new Error(`${a} (${a.length}) can't fit a ${size}-wide row; use ${size} letters, or ${size - 4} or fewer`);
    const s = starts[Math.floor(rng() * starts.length)];
    placed.push({ answer: a, row: r, col: s }, { answer: b, row: size - 1 - r, col: size - s - b.length });
  }
  if (rows.length % 2) {
    const a = left.pop();
    if ((size - a.length) % 2) throw new Error(`The middle theme answer ${a} needs an odd number of letters`);
    const s = (size - a.length) / 2;
    if (s !== 0 && s - 1 < 3) throw new Error(`The middle theme answer ${a} (${a.length}) must be ${size} letters or ${size - 8} or fewer`);
    placed.push({ answer: a, row: (size - 1) / 2, col: s });
  }
  return placed;
}

/**
 * A random symmetric layout around fixed theme rows. Theme squares stay white
 * and the squares at either end of each theme answer are black.
 */
export function themedLayout(size, rng, placed, { blackRatio = 0.17, maxWordLength = 10 } = {}) {
  const target = Math.round(size * size * blackRatio);
  const fixedWhite = new Set();
  const fixedBlack = new Set();
  for (const { answer, row, col } of placed) {
    for (let i = 0; i < answer.length; i++) fixedWhite.add(row * size + col + i);
    if (col > 0) fixedBlack.add(row * size + col - 1);
    if (col + answer.length < size) fixedBlack.add(row * size + col + answer.length);
  }
  const themeRun = (r, c) => placed.some((p) => p.row === r && c >= p.col && c < p.col + p.answer.length);
  // Words too long, ignoring the theme answers themselves.
  const tooLong = (grid) => {
    for (let r = 0; r < size; r++)
      for (let c = 0; c < size; c++) {
        if (grid[r][c] === "#") continue;
        const [a, d] = runsThrough(grid, r, c);
        if ((a > maxWordLength && !themeRun(r, c)) || d > maxWordLength) return true;
      }
    return false;
  };
  const shortOk = (grid) => {
    for (let r = 0; r < size; r++)
      for (let c = 0; c < size; c++) {
        if (grid[r][c] === "#") continue;
        const [a, d] = runsThrough(grid, r, c);
        if (a < 3 || d < 3) return false;
      }
    return true;
  };
  for (let attempt = 0; attempt < 3000; attempt++) {
    const grid = emptyGrid(size);
    let blacks = 0;
    for (const k of fixedBlack) {
      const r = Math.floor(k / size), c = k % size;
      if (grid[r][c] !== "#") blacks++;
      grid[r][c] = "#";
    }
    if (!shortOk(grid)) throw new Error("The theme rows leave words shorter than 3 letters");
    let stalls = 0;
    while (stalls < 300) {
      const long = tooLong(grid);
      if (blacks >= target && !long) break;
      const choices = [];
      for (let r = 0; r < size; r++)
        for (let c = 0; c < size; c++) {
          const k = r * size + c;
          if (grid[r][c] === "#" || fixedWhite.has(k) || fixedWhite.has(size * size - 1 - k)) continue;
          const [a, d] = runsThrough(grid, r, c);
          if (long && a <= maxWordLength && d <= maxWordLength) continue;
          choices.push({ r, c, w: (a + d) ** 3 });
        }
      if (!choices.length) break;
      let pick = rng() * choices.reduce((t, x) => t + x.w, 0);
      const { r, c } = choices.find((x) => (pick -= x.w) <= 0) ?? choices[choices.length - 1];
      const r2 = size - 1 - r, c2 = size - 1 - c;
      grid[r][c] = "#";
      grid[r2][c2] = "#";
      if (shortOk(grid) && whiteConnected(grid)) {
        blacks += r === r2 && c === c2 ? 1 : 2;
        stalls = 0;
      } else {
        grid[r][c] = null;
        grid[r2][c2] = null;
        stalls++;
      }
    }
    if (blacks <= target * 1.25 + 2 && !tooLong(grid) && shortOk(grid) && whiteConnected(grid)) return grid;
  }
  throw new Error(`Could not make a themed ${size}x${size} layout`);
}

/**
 * A themed layout with the theme letters written in, where every slot that
 * crosses a theme answer still has at least `minChoices` words that fit.
 * Tries up to `tries` layouts; null if none works.
 */
export function themedGridFor(size, rng, answers, words, { tries = 400, minChoices = 3, ...layoutOpts } = {}) {
  for (let t = 0; t < tries; t++) {
    const placed = arrangeTheme(size, answers, rng);
    let grid;
    try {
      grid = themedLayout(size, rng, placed, layoutOpts);
    } catch {
      continue;
    }
    for (const { answer, row, col } of placed) [...answer].forEach((ch, i) => (grid[row][col + i] = ch));
    const { slots } = findSlots(grid);
    const ok = slots.every((s) => {
      const pattern = s.cells.map(([r, c]) => grid[r][c]);
      if (pattern.every((ch) => !ch) || pattern.every((ch) => ch)) return true;
      return words.count(pattern) >= minChoices;
    });
    if (ok) return grid;
  }
  return null;
}
