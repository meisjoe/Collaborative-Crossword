import { useMemo } from "react";
import { Text, View } from "react-native";
import { useTheme } from "../lib/theme";
import { initial } from "../lib/initial";
import type { Dir } from "../lib/puzzle";
import type { Cell, Clue, Puzzle } from "../lib/types";
import type { WordValue } from "../lib/help";

type Props = {
  puzzle: Puzzle;
  cellsOf: (c: Clue) => number[];
  cells: Record<number, Cell>;
  valueOf: (dir: Dir, number: number) => WordValue | undefined;
  names: Record<string, string>;
  colors: Record<string, string>;
  me: string;
};

/**
 * Group puzzles: who stands to score the most. Every fully filled word counts
 * for whoever typed most of it, at what it's worth right now (after help), as
 * if it's right. It never says whether anything is right, so it can't be used
 * to check answers: real points still wait for the finish. Leader first, on
 * the left, then second place and so on: a nudge to compete.
 */
export function PotentialGauge({ puzzle, cellsOf, cells, valueOf, names, colors, me }: Props) {
  const t = useTheme();
  const totals = useMemo(() => {
    const sum: Record<string, number> = {};
    for (const dir of ["across", "down"] as Dir[]) {
      for (const clue of puzzle.clues[dir]) {
        const idxs = cellsOf(clue);
        if (!idxs.every((i) => cells[i]?.letter)) continue;
        const worth = valueOf(dir, clue.number)?.points ?? 0;
        if (!worth) continue;
        const typed: Record<string, number> = {};
        for (const i of idxs) {
          const by = cells[i].filled_by;
          if (by && !cells[i].revealed) typed[by] = (typed[by] ?? 0) + 1;
        }
        const top = Math.max(0, ...Object.values(typed));
        const leaders = Object.keys(typed).filter((u) => typed[u] === top);
        // A tie goes to whoever finishes the word; until then, share it.
        for (const u of leaders) sum[u] = (sum[u] ?? 0) + worth / leaders.length;
      }
    }
    return Object.entries(sum)
      .map(([id, pts]) => ({ id, pts: Math.round(pts) }))
      .filter((r) => r.pts > 0)
      .sort((a, b) => b.pts - a.pts);
  }, [puzzle, cellsOf, cells, valueOf]);

  const all = totals.reduce((s, r) => s + r.pts, 0);
  if (!all) return null;
  const lead = totals[0];
  const who = (id: string) => (id === me ? "You" : names[id] ?? "Someone");
  const tied = totals.length > 1 && totals[1].pts === lead.pts;
  const mine = totals.find((r) => r.id === me);
  // A nudge to compete: the gap to the leader, or the lead you're defending.
  const line = tied
    ? "Tied for the lead"
    : lead.id === me
      ? totals.length > 1
        ? `You lead by ${lead.pts - totals[1].pts}`
        : "You lead"
      : `You're ${lead.pts - (mine?.pts ?? 0)} behind ${who(lead.id)}`;

  return (
    <View style={{ gap: 4, alignSelf: "stretch", maxWidth: 560, width: "100%", marginHorizontal: "auto" }} testID="potential-gauge" accessibilityLabel={`Potential points: ${totals.map((r) => `${r.id === me ? "you" : names[r.id]} ${r.pts}`).join(", ")}`}>
      <View style={{ flexDirection: "row", height: 8, borderRadius: 4, overflow: "hidden", backgroundColor: t.line }}>
        {totals.map((r) => (
          <View key={r.id} style={{ flex: r.pts, backgroundColor: colors[r.id] ?? t.muted }} />
        ))}
      </View>
      <View style={{ flexDirection: "row", flexWrap: "wrap", columnGap: 10, rowGap: 2, alignItems: "center" }}>
        <Text style={{ color: t.text, fontSize: 12, fontWeight: "700" }} testID="potential-leader">
          {line}
        </Text>
        {totals.map((r, i) => (
          <View key={r.id} style={{ flexDirection: "row", alignItems: "center", gap: 3 }} testID={`potential-${i}`}>
            <Text style={{ color: t.muted, fontSize: 11, fontWeight: "700" }}>{i + 1}.</Text>
            <View style={{ width: 14, height: 14, borderRadius: 7, backgroundColor: colors[r.id] ?? t.muted, alignItems: "center", justifyContent: "center" }}>
              <Text style={{ color: "#fff", fontSize: 8, fontWeight: "800" }}>{initial(names[r.id])}</Text>
            </View>
            <Text style={{ color: t.text, fontSize: 12, fontWeight: r.id === me ? "800" : "600", fontVariant: ["tabular-nums"] }}>{r.pts}</Text>
          </View>
        ))}
        <Text style={{ color: t.muted, fontSize: 11 }}>potential pts</Text>
      </View>
    </View>
  );
}
