import { useState } from "react";
import { Pressable, StyleSheet, Text, View, useWindowDimensions, type LayoutChangeEvent } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { useTheme } from "../lib/theme";

const ROWS = ["QWERTYUIOP", "ASDFGHJKL", "ZXCVBNM"];
// Laid out like the phone's own keyboard (iPhone and Gboard alike), so every
// letter is where thumbs expect it: rows are 10 key-widths across; the middle
// row is set in half a key each side; the bottom row has 1.5-key slots either
// side around Z–M: Across/Down where Shift would be, Delete on the right.
const GAP = 6; // between keys
const SIDE = 3; // keyboard edge to the first key
const MAX_WIDTH = 520; // tablets: don't stretch keys across the whole screen

/** On-screen keyboard: crossword apps use their own so the grid stays visible. */
export function Keyboard({
  onKey,
  onBackspace,
  dir,
  onToggleDir,
  pencil,
}: {
  onKey: (letter: string) => void;
  onBackspace: () => void;
  /** Current direction, and a switch for it in Shift's place. */
  dir?: "across" | "down";
  onToggleDir?: () => void;
  /** Pencil mode on: letters are typed as guesses (keys shown lighter). */
  pencil?: boolean;
}) {
  const t = useTheme();
  const { width: screen } = useWindowDimensions();
  const [measured, setMeasured] = useState<number | null>(null);
  const width = measured ?? Math.min(screen, MAX_WIDTH);
  const key = (width - 2 * SIDE - 9 * GAP) / 10;
  const slot = 1.5 * key + 0.5 * GAP; // Shift's place / Delete

  const letter = (k: string) => (
    <Pressable
      key={k}
      testID={`key-${k}`}
      onPress={() => onKey(k)}
      style={({ pressed }) => [styles.key, { width: key, backgroundColor: pressed ? t.selectedWord : t.card, borderColor: t.line }]}
    >
      <Text style={[styles.label, { color: pencil ? t.muted : t.text, fontStyle: pencil ? "italic" : "normal" }]}>{k}</Text>
    </Pressable>
  );

  return (
    <View style={styles.wrap} onLayout={(e: LayoutChangeEvent) => setMeasured(e.nativeEvent.layout.width)} testID="keyboard">
      <View style={styles.row}>{[...ROWS[0]].map(letter)}</View>
      <View style={[styles.row, { paddingHorizontal: (key + GAP) / 2 }]}>{[...ROWS[1]].map(letter)}</View>
      <View style={styles.row}>
        {onToggleDir ? (
          <Pressable
            testID="key-direction"
            accessibilityRole="button"
            accessibilityLabel={`Typing ${dir}. Switch to ${dir === "across" ? "down" : "across"}`}
            onPress={onToggleDir}
            style={({ pressed }) => [styles.key, { width: slot, backgroundColor: pressed ? t.selectedWord : t.line, borderColor: t.line }]}
          >
            <Ionicons name={dir === "down" ? "arrow-down" : "arrow-forward"} size={20} color={t.text} />
          </Pressable>
        ) : (
          <View style={{ width: slot }} />
        )}
        {[...ROWS[2]].map(letter)}
        <Pressable
          testID="key-backspace"
          accessibilityLabel="Delete"
          onPress={onBackspace}
          style={({ pressed }) => [styles.key, { width: slot, backgroundColor: pressed ? t.selectedWord : t.line, borderColor: t.line }]}
        >
          <Ionicons name="backspace-outline" size={22} color={t.text} />
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: 10, paddingHorizontal: SIDE, paddingTop: 8, paddingBottom: 6, width: "100%", maxWidth: MAX_WIDTH, alignSelf: "center" },
  row: { flexDirection: "row", justifyContent: "center", gap: GAP },
  key: { height: 44, borderRadius: 6, borderWidth: 1, alignItems: "center", justifyContent: "center" },
  label: { fontSize: 20, fontWeight: "500" },
});
