import { memo } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { useTheme } from "../lib/theme";
import type { Analysis } from "../lib/puzzle";
import type { Cell } from "../lib/types";

export type Cursor = { idx: number; color: string; name: string };

type Props = {
  a: Analysis;
  cells: Record<number, Cell>;
  selected: number;
  word: Set<number>;
  wrong: Set<number>;
  /** Squares typed in pencil (a guess): shown lighter and slanted. */
  pencil?: Set<number>;
  cursors: Cursor[];
  colors: Record<string, string>;
  /** Player names, so screen readers can say who typed a letter. */
  names?: Record<string, string>;
  /** The clue being typed, read out with the selected square. */
  selectedClue?: string;
  cellSize: number;
  onPress: (idx: number) => void;
};

const NO_PENCIL = new Set<number>();

/** What a screen reader says for one square, e.g. "Row 1, column 3. 3 Down, 1 Across. Letter A, by Sam. Selected." */
export function squareLabel(
  a: Analysis,
  idx: number,
  cell: Cell | undefined,
  o: { selected?: boolean; wrong?: boolean; pencil?: boolean; by?: string; clue?: string } = {},
) {
  const parts = [`Row ${Math.floor(idx / a.n) + 1}, column ${(idx % a.n) + 1}`];
  const across = a.clueAt.across[idx];
  const down = a.clueAt.down[idx];
  const clues = [across && `${across.number} Across`, down && `${down.number} Down`].filter(Boolean);
  if (clues.length) parts.push(clues.join(", "));
  if (cell?.letter) {
    let l = `Letter ${cell.letter}`;
    if (o.by) l += `, by ${o.by}`;
    if (cell.revealed) l += ", revealed";
    else if (o.pencil) l += ", pencil guess";
    if (o.wrong) l += ", marked wrong";
    parts.push(l);
  } else parts.push("Empty");
  if (o.selected) parts.push(o.clue ? `Selected. ${o.clue}` : "Selected");
  return parts.join(". ");
}

export const Grid = memo(function Grid({ a, cells, selected, word, wrong, pencil = NO_PENCIL, cursors, colors, names, selectedClue, cellSize, onPress }: Props) {
  const t = useTheme();
  const size = cellSize * a.n;
  const others = new Map(cursors.map((c) => [c.idx, c]));
  return (
    <View
      testID="grid"
      style={[styles.grid, { width: size + 2, height: size + 2, borderColor: t.gridLine, backgroundColor: t.gridLine }]}
    >
      {Array.from({ length: a.n * a.n }, (_, idx) => {
        if (a.black.has(idx)) {
          return <View key={idx} aria-hidden importantForAccessibility="no" accessibilityElementsHidden style={{ width: cellSize, height: cellSize, backgroundColor: t.black }} />;
        }
        const cell = cells[idx];
        const other = others.get(idx);
        const bg = idx === selected ? t.selectedCell : word.has(idx) ? t.selectedWord : t.card;
        const guess = !!cell && !cell.revealed && pencil.has(idx);
        const letterColor = cell?.revealed ? t.revealed : wrong.has(idx) ? t.wrong : (cell?.filled_by && colors[cell.filled_by]) || t.text;
        return (
          <Pressable
            key={idx}
            testID={`cell-${idx}`}
            accessibilityRole="button"
            accessibilityState={{ selected: idx === selected }}
            accessibilityLabel={squareLabel(a, idx, cell, {
              selected: idx === selected,
              wrong: wrong.has(idx),
              pencil: guess,
              by: cell?.filled_by ? (names?.[cell.filled_by] ?? undefined) : undefined,
              clue: idx === selected ? selectedClue : undefined,
            })}
            onPress={() => onPress(idx)}
            style={{
              width: cellSize,
              height: cellSize,
              backgroundColor: bg,
              borderWidth: StyleSheet.hairlineWidth,
              borderColor: t.line,
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            {other && idx !== selected && (
              <View pointerEvents="none" style={[StyleSheet.absoluteFill, { borderWidth: 3, borderColor: other.color }]} />
            )}
            {a.numbers[idx] ? (
              <Text style={[styles.num, { fontSize: Math.max(8, cellSize * 0.26), color: t.muted }]}>{a.numbers[idx]}</Text>
            ) : null}
            <Text
              style={[
                { fontSize: cellSize * 0.56, fontWeight: "600", color: letterColor },
                guess && { fontWeight: "400", fontStyle: "italic", opacity: 0.5 },
              ]}
            >
              {cell?.letter ?? ""}
            </Text>
            {cell?.revealed && (
              // A corner mark, so revealed squares don't rely on color alone.
              <View pointerEvents="none" testID={`revealed-${idx}`} style={[styles.corner, { borderTopColor: t.revealed, borderLeftWidth: Math.max(6, cellSize * 0.28), borderTopWidth: Math.max(6, cellSize * 0.28) }]} />
            )}
            {wrong.has(idx) && <View pointerEvents="none" testID={`wrong-${idx}`} style={[styles.slash, { backgroundColor: t.wrong }]} />}
          </Pressable>
        );
      })}
    </View>
  );
});

const styles = StyleSheet.create({
  grid: { flexDirection: "row", flexWrap: "wrap", borderWidth: 1, alignSelf: "center" },
  num: { position: "absolute", top: 1, left: 2 },
  corner: { position: "absolute", top: 0, right: 0, width: 0, height: 0, borderLeftColor: "transparent", borderStyle: "solid" },
  slash: { position: "absolute", width: "120%", height: 2, transform: [{ rotate: "-45deg" }], opacity: 0.7 },
});
