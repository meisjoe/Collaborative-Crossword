import { Modal, Platform, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { useTheme } from "../lib/theme";
import { Button } from "./ui";

export type HelpAction =
  | { kind: "hint" }
  | { kind: "check"; scope: "square" | "word" | "puzzle" }
  | { kind: "clear"; scope: "word" | "puzzle" }
  | { kind: "reveal"; scope: "square" | "word" | "puzzle" };

/**
 * All the ways to get help, each with what it costs. Opens as a sheet over
 * the puzzle so it works the same on phones and computers.
 */
export function HelpMenu({
  visible,
  onClose,
  onAction,
  hintsLeft,
  isGroup,
  onReport,
  reported,
}: {
  visible: boolean;
  onClose: () => void;
  onAction: (a: HelpAction) => void;
  hintsLeft: number;
  isGroup: boolean;
  /** Report the current clue to the clue editors (online only). */
  onReport?: () => void;
  reported?: boolean;
}) {
  const t = useTheme();
  const act = (a: HelpAction) => {
    onClose();
    onAction(a);
  };
  const Row = ({ title, cost, children }: { title: string; cost: string; children: React.ReactNode }) => (
    <View style={[styles.row, { borderBottomColor: t.line }]}>
      <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "baseline", gap: 8 }}>
        <Text style={{ color: t.text, fontSize: 16, fontWeight: "600" }}>{title}</Text>
        <Text style={{ color: t.accent, fontSize: 13, fontWeight: "600" }}>{cost}</Text>
      </View>
      <View style={styles.buttons}>{children}</View>
    </View>
  );

  return (
    <Modal visible={visible} transparent animationType={Platform.OS === "web" ? "none" : "slide"} onRequestClose={onClose}>
      <Pressable style={styles.backdrop} onPress={onClose} accessibilityLabel="Close help" />
      <View style={[styles.sheet, { backgroundColor: t.card, borderColor: t.line }]} testID="help-menu">
        <ScrollView contentContainerStyle={{ padding: 16, gap: 4 }}>
          <Text style={{ color: t.text, fontSize: 18, fontWeight: "700", marginBottom: 4 }}>Help</Text>
          <Text style={{ color: t.muted, fontSize: 13, marginBottom: 8 }}>
            Help lowers the points a word is worth{isGroup ? " for everyone in the group" : ""}.
          </Text>
          <Row title="Hint: another clue" cost="−25% for this word">
            <Button
              small
              kind="secondary"
              title={hintsLeft > 0 ? `Show a hint (${hintsLeft} left)` : "No hints left"}
              disabled={hintsLeft <= 0}
              onPress={() => act({ kind: "hint" })}
              testID="help-hint"
            />
          </Row>
          <Row title="Check for mistakes" cost="½ points for words with a mistake">
            <Button small kind="secondary" title="Square" onPress={() => act({ kind: "check", scope: "square" })} testID="help-check-square" />
            <Button small kind="secondary" title="Word" onPress={() => act({ kind: "check", scope: "word" })} testID="help-check-word" />
            <Button small kind="secondary" title="Puzzle" onPress={() => act({ kind: "check", scope: "puzzle" })} testID="check" />
          </Row>
          <Row title="Clear mistakes" cost="½ points for words with a mistake">
            <Button small kind="secondary" title="Word" onPress={() => act({ kind: "clear", scope: "word" })} testID="help-clear-word" />
            <Button small kind="secondary" title="Puzzle" onPress={() => act({ kind: "clear", scope: "puzzle" })} testID="help-clear-puzzle" />
          </Row>
          <Row title="Reveal the answer" cost="no points for revealed words">
            <Button small kind="secondary" title="Square" onPress={() => act({ kind: "reveal", scope: "square" })} testID="help-reveal-square" />
            <Button small kind="secondary" title="Word" onPress={() => act({ kind: "reveal", scope: "word" })} testID="help-reveal-word" />
            <Button small kind="secondary" title="Puzzle" onPress={() => act({ kind: "reveal", scope: "puzzle" })} testID="help-reveal-puzzle" />
          </Row>
          {onReport && (
            <Row title="Something wrong with this clue?" cost="">
              <Button
                small
                kind="secondary"
                title={reported ? "Reported · change it" : "Report this clue"}
                onPress={() => {
                  onClose();
                  onReport();
                }}
                testID="help-report-clue"
              />
            </Row>
          )}
          <View style={{ marginTop: 8 }}>
            <Button kind="secondary" title="Close" onPress={onClose} />
          </View>
        </ScrollView>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { position: "absolute", top: 0, left: 0, right: 0, bottom: 0, backgroundColor: "#0006" },
  sheet: {
    position: "absolute",
    left: 12,
    right: 12,
    bottom: 12,
    maxWidth: 520,
    alignSelf: "center",
    marginHorizontal: "auto",
    maxHeight: "85%",
    borderRadius: 14,
    borderWidth: 1,
  },
  row: { paddingVertical: 10, borderBottomWidth: StyleSheet.hairlineWidth, gap: 8 },
  buttons: { flexDirection: "row", gap: 8, flexWrap: "wrap" },
});
