import type { Clue, Puzzle } from "./types";

export type Dir = "across" | "down";

/** Precomputed lookups for a puzzle grid. Cell index = row * size + col. */
export function analyze(p: Puzzle) {
  const n = p.size;
  const black = new Set<number>();
  const numbers: Record<number, number> = {};
  p.grid.forEach((row, r) =>
    row.forEach((v, c) => {
      const idx = r * n + c;
      if (v === "#") black.add(idx);
      else if (typeof v === "number" && v > 0) numbers[idx] = v;
    }),
  );
  const clueAt: Record<Dir, Record<number, Clue>> = { across: {}, down: {} };
  for (const dir of ["across", "down"] as Dir[]) {
    for (const clue of p.clues[dir]) for (const [r, c] of clue.cells) clueAt[dir][r * n + c] = clue;
  }
  const cellsOf = (clue: Clue) => clue.cells.map(([r, c]) => r * n + c);
  const squares = n * n - black.size;
  return { n, black, numbers, clueAt, cellsOf, squares };
}
export type Analysis = ReturnType<typeof analyze>;

/** The clue that comes after (or before) this one, wrapping from across to down. */
export function stepClue(p: Puzzle, dir: Dir, number: number, delta: 1 | -1): { dir: Dir; clue: Clue } {
  const all = [...p.clues.across.map((c) => ({ dir: "across" as Dir, clue: c })), ...p.clues.down.map((c) => ({ dir: "down" as Dir, clue: c }))];
  const i = all.findIndex((x) => x.dir === dir && x.clue.number === number);
  return all[(i + delta + all.length) % all.length];
}

export function formatTime(seconds: number) {
  const s = Math.max(0, Math.floor(seconds));
  const m = Math.floor(s / 60);
  const h = Math.floor(m / 60);
  const pad = (x: number) => String(x).padStart(2, "0");
  return h ? `${h}:${pad(m % 60)}:${pad(s % 60)}` : `${m}:${pad(s % 60)}`;
}

/** A clue as shown: its text, plus "(2 words)" when the answer is a phrase; theme answers are starred. */
export function clueText(c: { clue: string; words?: number; theme?: boolean }) {
  const text = `${c.theme ? "★ " : ""}${c.clue || "(clue coming soon)"}`;
  return c.words && c.words > 1 ? `${text} (${c.words} words)` : text;
}
