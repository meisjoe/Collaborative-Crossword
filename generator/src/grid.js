// Grid layouts: where the black squares go, and the across/down slots that
// result. Layouts follow standard American crossword rules:
//   - 180-degree rotational symmetry
//   - every word is at least 3 letters (so every letter is in two words)
//   - all white squares connected
//   - a sensible share of black squares

/** A grid is an array of rows; each cell is "#" (black) or null/letter. */

export function emptyGrid(size) {
  return Array.from({ length: size }, () => Array(size).fill(null));
}

/** Across and down slots, numbered the standard way. */
export function findSlots(grid) {
  const n = grid.length;
  const isWhite = (r, c) => r >= 0 && c >= 0 && r < n && c < n && grid[r][c] !== "#";
  const slots = [];
  const numbers = emptyNumbers(n);
  let num = 0;
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      if (!isWhite(r, c)) continue;
      const startsAcross = !isWhite(r, c - 1) && isWhite(r, c + 1);
      const startsDown = !isWhite(r - 1, c) && isWhite(r + 1, c);
      if (!startsAcross && !startsDown) continue;
      num++;
      numbers[r][c] = num;
      if (startsAcross) {
        const cells = [];
        for (let cc = c; isWhite(r, cc); cc++) cells.push([r, cc]);
        slots.push({ number: num, dir: "across", cells });
      }
      if (startsDown) {
        const cells = [];
        for (let rr = r; isWhite(rr, c); rr++) cells.push([rr, c]);
        slots.push({ number: num, dir: "down", cells });
      }
    }
  }
  return { slots, numbers };
}

function emptyNumbers(n) {
  return Array.from({ length: n }, () => Array(n).fill(0));
}

/** Lengths of every maximal run of white squares, across and down. */
function runLengths(grid) {
  const n = grid.length;
  const runs = [];
  for (let line = 0; line < n; line++) {
    for (const across of [true, false]) {
      let len = 0;
      for (let i = 0; i <= n; i++) {
        const white = i < n && (across ? grid[line][i] : grid[i][line]) !== "#";
        if (white) len++;
        else {
          if (len) runs.push(len);
          len = 0;
        }
      }
    }
  }
  return runs;
}

export function whiteConnected(grid) {
  const n = grid.length;
  let start = null;
  let whites = 0;
  for (let r = 0; r < n; r++)
    for (let c = 0; c < n; c++)
      if (grid[r][c] !== "#") {
        whites++;
        start ??= [r, c];
      }
  if (!start) return false;
  const seen = new Set([start.join()]);
  const stack = [start];
  while (stack.length) {
    const [r, c] = stack.pop();
    for (const [dr, dc] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const rr = r + dr, cc = c + dc;
      if (rr < 0 || cc < 0 || rr >= n || cc >= n || grid[rr][cc] === "#") continue;
      const k = rr + "," + cc;
      if (!seen.has(k)) {
        seen.add(k);
        stack.push([rr, cc]);
      }
    }
  }
  return seen.size === whites;
}

export function isValidLayout(grid, maxWordLength) {
  const runs = runLengths(grid);
  return (
    runs.every((len) => len >= 3 && len <= maxWordLength) && whiteConnected(grid)
  );
}

/** Typical share of black squares for each size. */
export function defaultBlackRatio(size) {
  if (size <= 5) return 0.12;
  if (size <= 7) return 0.15;
  if (size <= 11) return 0.17;
  if (size <= 15) return 0.18;
  return 0.19;
}

/**
 * Random symmetric layout. Adds black squares in symmetric pairs, keeping
 * every word at least 3 letters, until the target share is reached and no
 * word is longer than maxWordLength.
 */
export function randomLayout(size, rng, { blackRatio = defaultBlackRatio(size), maxWordLength = size } = {}) {
  const target = Math.round(size * size * blackRatio);
  for (let attempt = 0; attempt < 2000; attempt++) {
    const grid = emptyGrid(size);
    let blacks = 0;
    let stalls = 0;
    while (stalls < 300) {
      const tooLong = runLengths(grid).some((l) => l > maxWordLength);
      if (blacks >= target && !tooLong) break;
      // Prefer squares whose across and down words are both long, so each
      // black square breaks up long words instead of making little blocks.
      // While a word is still too long, only consider squares inside one.
      const choices = [];
      for (let r = 0; r < size; r++)
        for (let c = 0; c < size; c++) {
          if (grid[r][c] === "#") continue;
          const [a, d] = runsThrough(grid, r, c);
          if (tooLong && a <= maxWordLength && d <= maxWordLength) continue;
          choices.push({ r, c, w: (a + d) ** 3 });
        }
      if (!choices.length) break;
      let pick = rng() * choices.reduce((t, x) => t + x.w, 0);
      const { r, c } = choices.find((x) => (pick -= x.w) <= 0) ?? choices[choices.length - 1];
      const r2 = size - 1 - r, c2 = size - 1 - c;
      grid[r][c] = "#";
      grid[r2][c2] = "#";
      if (runLengths(grid).every((l) => l >= 3) && whiteConnected(grid)) {
        blacks += r === r2 && c === c2 ? 1 : 2;
        stalls = 0;
      } else {
        grid[r][c] = null;
        grid[r2][c2] = null;
        stalls++;
      }
    }
    if (blacks <= target * 1.2 + 2 && isValidLayout(grid, maxWordLength)) return grid;
  }
  throw new Error(`Could not make a ${size}x${size} layout; try a different --black-ratio or --max-word`);
}

/** Length of the across and down runs through a white square. */
export function runsThrough(grid, r, c) {
  const n = grid.length;
  let a = 1, d = 1;
  for (let cc = c - 1; cc >= 0 && grid[r][cc] !== "#"; cc--) a++;
  for (let cc = c + 1; cc < n && grid[r][cc] !== "#"; cc++) a++;
  for (let rr = r - 1; rr >= 0 && grid[rr][c] !== "#"; rr--) d++;
  for (let rr = r + 1; rr < n && grid[rr][c] !== "#"; rr++) d++;
  return [a, d];
}

/** Parse a layout drawn with "#" for black and "." for white, one row per line. */
export function parseLayout(text) {
  const rows = text.trim().split(/\r?\n/).map((l) => l.trim());
  const n = rows.length;
  if (rows.some((r) => r.length !== n)) throw new Error("Layout must be square");
  return rows.map((r) => [...r].map((ch) => (ch === "#" ? "#" : /[A-Za-z]/.test(ch) ? ch.toUpperCase() : null)));
}

export function gridToText(grid) {
  return grid.map((row) => row.map((c) => c ?? ".").join("")).join("\n");
}
