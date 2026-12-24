// What players see as a puzzle's name. Generated puzzles are titled like
// "15x15 Medium #359856284", and the number means nothing to anyone, so they
// show as the level and size plus when this game was started, in the
// player's own time: "Medium 15×15 · Today 3:42 PM". Puzzles with a real
// title (a theme, say) keep it, with the start time after it.

type PuzzleLike = { title: string; size: number; difficulty_score?: number | null; weekly_on?: string | null };

const GENERATED = /^\d+x\d+ (easy|medium|hard|expert) #\d+$/i;

export function levelName(p: { size: number; difficulty_score?: number | null }) {
  if (p.size >= 21) return "Expert";
  const s = p.difficulty_score ?? 5;
  return s <= 3 ? "Easy" : s <= 6 ? "Medium" : "Hard";
}

/** "Today 3:42 PM", "Yesterday 9:05 AM", "Sat, Nov 29, 3:42 PM" (with the year if it isn't this year). */
export function startedLabel(iso: string, now = new Date()) {
  const d = new Date(iso);
  const time = d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  const day = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((day(now) - day(d)) / 86400e3);
  if (diff === 0) return `Today ${time}`;
  if (diff === 1) return `Yesterday ${time}`;
  const date = d.toLocaleDateString(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
    ...(d.getFullYear() !== now.getFullYear() ? { year: "numeric" } : {}),
  });
  return `${date}, ${time}`;
}

export function puzzleName(p: PuzzleLike) {
  return GENERATED.test(p.title.trim()) ? `${levelName(p)} ${p.size}×${p.size}` : p.title;
}

/** "Daily · Mon, Dec 8" (a date with no time zone: YYYY-MM-DD). */
export function dailyTitle(day: string) {
  const [y, m, d] = day.split("-").map(Number);
  const date = new Date(y, m - 1, d);
  return `Daily · ${date.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric", ...(y !== new Date().getFullYear() ? { year: "numeric" } : {}) })}`;
}

/** A game's name: the puzzle's name and when it was started (or the daily's date). */
export function gameTitle(p: PuzzleLike | null | undefined, startedAt?: string | null, daily?: string | null) {
  if (daily) return dailyTitle(daily);
  if (!p) return "Puzzle";
  if (p.weekly_on) return `Sunday · ${p.title}`;
  const name = puzzleName(p);
  return startedAt ? `${name} · ${startedLabel(startedAt)}` : name;
}
