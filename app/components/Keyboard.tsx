import { Pressable, StyleSheet, Text, View } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { useTheme } from "../lib/theme";

const ROWS = ["QWERTYUIOP", "ASDFGHJKL", "ZXCVBNM"];

/** On-screen keyboard: crossword apps use their own so the grid stays visible. */
export function Keyboard({ onKey, onBackspace }: { onKey: (letter: string) => void; onBackspace: () => void }) {
  const t = useTheme();
  return (
    <View style={styles.wrap}>
      {ROWS.map((row, i) => (
        <View key={row} style={styles.row}>
          {[...row].map((k) => (
            <Pressable
              key={k}
              testID={`key-${k}`}
              onPress={() => onKey(k)}
              style={({ pressed }) => [styles.key, { backgroundColor: pressed ? t.selectedWord : t.card, borderColor: t.line }]}
            >
              <Text style={[styles.label, { color: t.text }]}>{k}</Text>
            </Pressable>
          ))}
          {i === 2 && (
            <Pressable
              testID="key-backspace"
              accessibilityLabel="Delete"
              onPress={onBackspace}
              style={({ pressed }) => [styles.key, styles.wide, { backgroundColor: pressed ? t.selectedWord : t.card, borderColor: t.line }]}
            >
              <Ionicons name="backspace-outline" size={22} color={t.text} />
            </Pressable>
          )}
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: 6, paddingHorizontal: 4, paddingVertical: 6, width: "100%", maxWidth: 520, alignSelf: "center" },
  row: { flexDirection: "row", justifyContent: "center", gap: 5 },
  key: { flex: 1, maxWidth: 46, height: 46, borderRadius: 6, borderWidth: 1, alignItems: "center", justifyContent: "center" },
  wide: { maxWidth: 70, flex: 1.5 },
  label: { fontSize: 18, fontWeight: "600" },
});
