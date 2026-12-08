import { Platform, Share } from "react-native";
import * as Clipboard from "expo-clipboard";
import type { Cell, Clue, Puzzle } from "./types";
import { levelName } from "./title";
import { shareableLink } from "./links";

type WordHelp = (dir: "across" | "down", number: number) => { multiplier: number } | undefined;

/**
 * A spoiler-free picture of the finished grid: ⬛ black squares, 🟩 words solved
 * without help, 🟨 words that used help (hints, checks), 🟦 revealed squares.
 */
export function resultGrid(puzzle: Puzzle, cells: Record<number, Cell>, cellsOf: (c: Clue) => number[], valueOf: WordHelp) {
  const n = puzzle.size;
  const helped = new Set<number>();
  for (const dir of ["across", "down"] as const)
    for (const c of puzzle.clues[dir]) if ((valueOf(dir, c.number)?.multiplier ?? 1) < 1) cellsOf(c).forEach((i) => helped.add(i));
  const rows: string[] = [];
  for (let r = 0; r < n; r++) {
    let row = "";
    for (let col = 0; col < n; col++) {
      const i = r * n + col;
      row += puzzle.grid[r][col] === "#" ? "⬛" : cells[i]?.revealed ? "🟦" : helped.has(i) ? "🟨" : "🟩";
    }
    rows.push(row);
  }
  return rows.join("\n");
}

export function resultText({
  puzzle,
  time,
  points,
  teammates,
  grid,
}: {
  puzzle: Puzzle;
  time: string;
  points: number | null;
  teammates: string[];
  grid: string;
}) {
  const with_ =
    teammates.length === 0 ? "" : ` with ${teammates.length === 1 ? teammates[0] : `${teammates.slice(0, -1).join(", ")} and ${teammates[teammates.length - 1]}`}`;
  const pts = points != null ? ` · ${points} pts` : "";
  return `🧩 ${levelName(puzzle)} ${puzzle.size}×${puzzle.size} crossword\nSolved in ${time}${with_}${pts}\n${grid}\n${shareableLink("/")}`;
}

/** The share sheet on phones (and browsers that have one); otherwise copy it. */
export async function shareText(text: string): Promise<"shared" | "copied"> {
  if (Platform.OS === "web") {
    const nav = typeof navigator !== "undefined" ? (navigator as any) : null;
    if (nav?.share) {
      try {
        await nav.share({ text });
        return "shared";
      } catch {
        /* cancelled or not allowed: copy instead */
      }
    }
    await Clipboard.setStringAsync(text);
    return "copied";
  }
  await Share.share({ message: text });
  return "shared";
}
