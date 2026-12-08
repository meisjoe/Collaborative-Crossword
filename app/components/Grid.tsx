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
  cellSize: number;
  onPress: (idx: number) => void;
};

const NO_PENCIL = new Set<number>();

export const Grid = memo(function Grid({ a, cells, selected, word, wrong, pencil = NO_PENCIL, cursors, colors, cellSize, onPress }: Props) {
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
          return <View key={idx} style={{ width: cellSize, height: cellSize, backgroundColor: t.black }} />;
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
            accessibilityLabel={`Square ${idx}${cell ? `, ${cell.letter}${guess ? ", pencil" : ""}` : ", empty"}`}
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
  slash: { position: "absolute", width: "120%", height: 2, transform: [{ rotate: "-45deg" }], opacity: 0.7 },
});
