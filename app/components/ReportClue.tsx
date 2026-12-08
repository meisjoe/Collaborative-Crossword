import { useState } from "react";
import { Modal, Platform, Pressable, Text, View } from "react-native";
import { supabase } from "../lib/supabase";
import { useTheme } from "../lib/theme";
import { friendlyError } from "../lib/errors";
import { Button, ErrorText, Field } from "./ui";
import type { Dir } from "../lib/puzzle";

const REASONS: { key: string; label: string }[] = [
  { key: "wrong", label: "Doesn't fit the answer" },
  { key: "unclear", label: "Too unclear" },
  { key: "typo", label: "Spelling or typo" },
  { key: "unkind", label: "Unkind or not family friendly" },
  { key: "other", label: "Something else" },
];

/** Tell the clue editors a clue needs a look. The answer isn't shown. */
export function ReportClue({
  gameId,
  dir,
  number,
  clue,
  onClose,
  onSent,
}: {
  gameId: string;
  dir: Dir;
  number: number;
  clue: string;
  onClose: () => void;
  onSent: () => void;
}) {
  const t = useTheme();
  const [reason, setReason] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [sent, setSent] = useState(false);

  async function send() {
    setBusy(true);
    setError("");
    const { error } = await supabase.rpc("report_clue", { g: gameId, the_dir: dir, the_number: number, the_reason: reason, the_note: note });
    setBusy(false);
    if (error) return setError(friendlyError(error));
    setSent(true);
    onSent();
  }

  return (
    <Modal visible transparent animationType={Platform.OS === "web" ? "none" : "fade"} onRequestClose={onClose}>
      <Pressable style={{ flex: 1, backgroundColor: "#0006" }} onPress={onClose} accessibilityLabel="Close" />
      <View
        testID="report-clue"
        style={{ position: "absolute", left: 12, right: 12, bottom: 12, maxWidth: 520, alignSelf: "center", marginHorizontal: "auto", borderRadius: 14, borderWidth: 1, borderColor: t.line, backgroundColor: t.card, padding: 16, gap: 10 }}
      >
        <Text style={{ color: t.text, fontSize: 18, fontWeight: "700" }}>Report this clue</Text>
        <Text style={{ color: t.muted, fontSize: 14 }}>
          {number} {dir === "across" ? "Across" : "Down"}: “{clue}”
        </Text>
        {sent ? (
          <>
            <Text style={{ color: t.text, fontSize: 15 }} testID="report-clue-thanks">
              Thanks! Our clue editors will take a look.
            </Text>
            <Button title="Done" onPress={onClose} testID="report-clue-done" />
          </>
        ) : (
          <>
            <View style={{ gap: 6 }}>
              {REASONS.map((r) => (
                <Pressable
                  key={r.key}
                  onPress={() => setReason(r.key)}
                  accessibilityRole="radio"
                  accessibilityState={{ checked: reason === r.key }}
                  testID={`report-reason-${r.key}`}
                  style={{ flexDirection: "row", alignItems: "center", gap: 10, paddingVertical: 8, paddingHorizontal: 10, borderRadius: 8, borderWidth: 1, borderColor: reason === r.key ? t.accent : t.line, backgroundColor: reason === r.key ? t.selectedWord : "transparent" }}
                >
                  <View style={{ width: 18, height: 18, borderRadius: 9, borderWidth: 2, borderColor: reason === r.key ? t.accent : t.muted, alignItems: "center", justifyContent: "center" }}>
                    {reason === r.key && <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: t.accent }} />}
                  </View>
                  <Text style={{ color: t.text, fontSize: 15 }}>{r.label}</Text>
                </Pressable>
              ))}
            </View>
            <Field label="Anything else? (optional)" value={note} onChangeText={setNote} maxLength={200} placeholder="What's off about it" testID="report-note" />
            <ErrorText>{error}</ErrorText>
            <View style={{ flexDirection: "row", gap: 8, justifyContent: "flex-end" }}>
              <Button kind="secondary" title="Cancel" onPress={onClose} />
              <Button title="Send report" disabled={!reason} busy={busy} onPress={send} testID="report-clue-send" />
            </View>
          </>
        )}
      </View>
    </Modal>
  );
}
