import { Text, View } from "react-native";
import { useTheme } from "../lib/theme";
import { levelColor } from "./PuzzlePicker";

/** A group's puzzle in progress, from my_group_progress. */
export type Progress = { group_id: string; game_id: string; title: string; size: number; level: string; filled: number; squares: number };
const LEVEL_NAME: Record<string, string> = { easy: "Easy", medium: "Medium", hard: "Hard", expert: "Expert" };

/** The level, size and how much is filled in (not how much is right). */
export function ActivePuzzle({ p }: { p: Progress }) {
  const t = useTheme();
  const color = levelColor(p.level, t);
  const pct = p.squares ? Math.round((100 * p.filled) / p.squares) : 0;
  return (
    <View style={{ gap: 4, marginTop: 4 }} testID={`progress-${p.group_id}`}>
      <Text style={{ color: t.text, fontSize: 14 }}>
        <Text style={{ color, fontWeight: "700" }}>{LEVEL_NAME[p.level] ?? p.level}</Text> {p.size}×{p.size} in progress · {pct}% filled
      </Text>
      <View style={{ height: 6, borderRadius: 3, backgroundColor: t.line, overflow: "hidden" }}>
        <View style={{ width: `${pct}%`, height: 6, backgroundColor: color }} />
      </View>
    </View>
  );
}
