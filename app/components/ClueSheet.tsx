import { useEffect, useRef, useState } from "react";
import { Modal, Platform, Pressable, ScrollView, Text, View, type ScrollViewInstance } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Ionicons from "@expo/vector-icons/Ionicons";
import { useTextScale, useTheme } from "../lib/theme";
import { clueText, type Dir } from "../lib/puzzle";
import type { Cell, Clue, Puzzle } from "../lib/types";

/**
 * Every clue on one sheet, for phones (wide screens show the lists beside the
 * grid). Opens on the current direction, scrolled to the current clue; finished
 * answers are greyed out. Tapping a clue jumps to it.
 */
export function ClueSheet({
  puzzle,
  dir,
  current,
  cells,
  cellsOf,
  onPick,
  onClose,
}: {
  puzzle: Puzzle;
  dir: Dir;
  current?: number;
  cells: Record<number, Cell>;
  cellsOf: (c: Clue) => number[];
  onPick: (d: Dir, c: Clue) => void;
  onClose: () => void;
}) {
  const t = useTheme();
  const fs = useTextScale();
  const insets = useSafeAreaInsets();
  const [tab, setTab] = useState<Dir>(dir);
  const scroll = useRef<ScrollViewInstance>(null);
  const rowY = useRef<Record<string, number>>({});
  const filled = (c: Clue) => cellsOf(c).every((i) => !!cells[i]?.letter);
  const left = (d: Dir) => puzzle.clues[d].filter((c) => !filled(c)).length;

  // Bring the current clue into view (a row down from the top) on open.
  const [laidOut, setLaidOut] = useState(false);
  useEffect(() => {
    if (!laidOut || tab !== dir || current == null) return;
    const y = rowY.current[`${dir}${current}`];
    if (y != null) scroll.current?.scrollTo({ y: Math.max(0, y - 48), animated: false });
  }, [laidOut, tab, dir, current]);

  return (
    <Modal visible transparent animationType={Platform.OS === "web" ? "none" : "slide"} onRequestClose={onClose}>
      <Pressable style={{ flex: 1, backgroundColor: "rgba(0,0,0,0.35)" }} onPress={onClose} accessibilityLabel="Close clue list" />
      <View
        testID="clue-sheet"
        style={{ position: "absolute", left: 0, right: 0, bottom: 0, height: "75%", backgroundColor: t.bg, borderTopLeftRadius: 16, borderTopRightRadius: 16, paddingBottom: insets.bottom }}
      >
        <View style={{ flexDirection: "row", alignItems: "center", padding: 12, gap: 8, borderBottomWidth: 1, borderColor: t.line }}>
          {(["across", "down"] as Dir[]).map((d) => (
            <Pressable
              key={d}
              onPress={() => setTab(d)}
              accessibilityRole="tab"
              accessibilityState={{ selected: tab === d }}
              testID={`clue-sheet-${d}`}
              style={{ flex: 1, paddingVertical: 8, borderRadius: 8, alignItems: "center", backgroundColor: tab === d ? t.selectedWord : t.card, borderWidth: 1, borderColor: tab === d ? t.accent : t.line }}
            >
              <Text style={{ color: t.text, fontWeight: "700", fontSize: 15 * fs }}>
                {d === "across" ? "Across" : "Down"} <Text style={{ color: t.muted, fontWeight: "400" }}>· {left(d)} left</Text>
              </Text>
            </Pressable>
          ))}
          <Pressable onPress={onClose} hitSlop={10} accessibilityLabel="Close" testID="clue-sheet-close">
            <Ionicons name="close" size={26} color={t.text} />
          </Pressable>
        </View>
        <ScrollView ref={scroll} contentContainerStyle={{ padding: 8 }} onLayout={() => setLaidOut(true)}>
          {puzzle.clues[tab].map((c) => {
            const active = tab === dir && c.number === current;
            const done = filled(c);
            return (
              <Pressable
                key={c.number}
                onLayout={(e) => (rowY.current[`${tab}${c.number}`] = e.nativeEvent.layout.y)}
                onPress={() => onPick(tab, c)}
                testID={`sheet-clue-${tab}-${c.number}`}
                accessibilityLabel={`${c.number} ${tab}: ${clueText(c)}${done ? ", filled in" : ""}`}
                style={({ pressed }) => ({ flexDirection: "row", gap: 10, paddingVertical: 10, paddingHorizontal: 8, borderRadius: 8, backgroundColor: active || pressed ? t.selectedWord : "transparent" })}
              >
                <Text style={{ color: done ? t.muted : t.text, fontWeight: "700", width: 28 * fs, textAlign: "right", fontSize: 16 * fs }}>{c.number}</Text>
                <Text style={{ color: done ? t.muted : t.text, flex: 1, fontSize: 16 * fs }}>{clueText(c)}</Text>
                {done && <Ionicons name="checkmark" size={18} color={t.muted} />}
              </Pressable>
            );
          })}
        </ScrollView>
      </View>
    </Modal>
  );
}
