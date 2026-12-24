// Solve replay: turns the keystroke log of a finished puzzle into a timeline
// that plays back in a few seconds, with long pauses squeezed out.

/** One change from the server: [user, square, letter (null = cleared), revealed, ms since start]. */
export type ReplayEntry = [string | null, number, string | null, boolean, number];

export type Step = { user: string | null; idx: number; letter: string | null; revealed: boolean; at: number; realMs: number };

/** Longest pause kept between two letters, before scaling (ms of real time). */
const MAX_GAP = 1500;

/**
 * Where each letter lands on the playback clock, in ms at normal speed. Pauses
 * longer than 1.5 s are cut down, then the whole thing is fitted into
 * `targetMs` (default 20 s). Very quick solves are stretched to at least
 * `minMs` (default 6 s) so there's something to watch. Fast bursts still get
 * at least `minStep` ms each so you can see them.
 */
export function timeline(entries: ReplayEntry[], targetMs = 20000, minStep = 12, minMs = 6000): Step[] {
  let t = 0;
  let prev = entries.length ? entries[0][4] : 0;
  const raw = entries.map(([user, idx, letter, revealed, ms]) => {
    t += Math.min(Math.max(0, ms - prev), MAX_GAP);
    prev = ms;
    return { user, idx, letter, revealed, at: t, realMs: ms };
  });
  const total = raw.length ? raw[raw.length - 1].at : 0;
  const scale = total > targetMs ? targetMs / total : total > 0 && total < minMs ? minMs / total : 1;
  // Never let the minimum gap push playback past the target length.
  const gap = Math.min(minStep, raw.length > 1 ? targetMs / raw.length : minStep);
  let last = -Infinity;
  return raw.map((s) => {
    const at = Math.max(s.at * scale, last + gap);
    last = at;
    return { ...s, at };
  });
}

/** How many letters each player typed that stayed in the finished grid (revealed squares don't count). */
export function lettersBy(steps: Step[]): Record<string, number> {
  const owner = new Map<number, string | null>();
  for (const s of steps) owner.set(s.idx, s.letter && !s.revealed ? s.user : null);
  const out: Record<string, number> = {};
  for (const u of owner.values()) if (u) out[u] = (out[u] ?? 0) + 1;
  return out;
}
