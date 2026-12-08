import { useState } from "react";
import { Modal, Platform, Pressable, Text, View } from "react-native";
import { supabase } from "../lib/supabase";
import { useTheme } from "../lib/theme";
import { friendlyError } from "../lib/errors";
import { Button, ErrorText, Field } from "./ui";
import type { Message } from "../lib/types";

const REASONS: { key: string; label: string }[] = [
  { key: "mean", label: "Mean or bullying" },
  { key: "inappropriate", label: "Not family friendly" },
  { key: "spam", label: "Spam" },
  { key: "other", label: "Something else" },
];

/**
 * What you can do with someone else's chat message: react to it (`top`, e.g. a
 * row of reactions) or report it to the moderators.
 */
export function MessageMenu({
  message,
  who,
  reported,
  mine,
  top,
  onClose,
  onReported,
}: {
  message: Message;
  who: string;
  reported: boolean;
  /** Your own message: react only. */
  mine?: boolean;
  top?: React.ReactNode;
  onClose: () => void;
  onReported: () => void;
}) {
  const t = useTheme();
  const [step, setStep] = useState<"menu" | "report" | "sent">("menu");
  const [reason, setReason] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function send() {
    setBusy(true);
    setError("");
    const { error } = await supabase.rpc("report_message", { m: message.id, the_reason: reason, the_note: note });
    setBusy(false);
    if (error) return setError(friendlyError(error));
    setStep("sent");
    onReported();
  }

  return (
    <Modal visible transparent animationType={Platform.OS === "web" ? "none" : "fade"} onRequestClose={onClose}>
      <Pressable style={{ flex: 1, backgroundColor: "#0006" }} onPress={onClose} accessibilityLabel="Close" />
      <View
        testID="message-menu"
        style={{ position: "absolute", left: 12, right: 12, bottom: 12, maxWidth: 480, alignSelf: "center", marginHorizontal: "auto", borderRadius: 14, borderWidth: 1, borderColor: t.line, backgroundColor: t.card, padding: 16, gap: 10 }}
      >
        <Text style={{ color: t.muted, fontSize: 13 }}>{mine ? "You said:" : `${who} said:`}</Text>
        <Text style={{ color: t.text, fontSize: 15 }} numberOfLines={4}>
          {message.body}
        </Text>
        {step === "menu" && (
          <>
            {top}
            {!mine && (
            <Pressable
              onPress={() => setStep("report")}
              accessibilityRole="button"
              testID="message-report"
              style={({ pressed }) => ({ flexDirection: "row", gap: 8, alignItems: "center", paddingVertical: 10, paddingHorizontal: 4, opacity: pressed ? 0.6 : 1 })}
            >
              <Text style={{ color: t.accent, fontSize: 15, fontWeight: "600" }}>{reported ? "Reported · change your report" : "Report this message"}</Text>
            </Pressable>
            )}
          </>
        )}
        {step === "report" && (
          <>
            <Text style={{ color: t.text, fontSize: 16, fontWeight: "700" }}>Why are you reporting it?</Text>
            <View style={{ gap: 6 }}>
              {REASONS.map((r) => (
                <Pressable
                  key={r.key}
                  onPress={() => setReason(r.key)}
                  accessibilityRole="radio"
                  accessibilityState={{ checked: reason === r.key }}
                  testID={`message-reason-${r.key}`}
                  style={{ paddingVertical: 8, paddingHorizontal: 10, borderRadius: 8, borderWidth: 1, borderColor: reason === r.key ? t.accent : t.line, backgroundColor: reason === r.key ? t.selectedWord : "transparent" }}
                >
                  <Text style={{ color: t.text, fontSize: 15 }}>{r.label}</Text>
                </Pressable>
              ))}
            </View>
            <Field label="Anything else? (optional)" value={note} onChangeText={setNote} maxLength={200} testID="message-report-note" />
            <Text style={{ color: t.muted, fontSize: 12 }}>A moderator will see the message, who sent it and your report. {who} won't know who reported it.</Text>
            <ErrorText>{error}</ErrorText>
            <View style={{ flexDirection: "row", gap: 8, justifyContent: "flex-end" }}>
              <Button kind="secondary" title="Cancel" onPress={onClose} />
              <Button title="Send report" disabled={!reason} busy={busy} onPress={send} testID="message-report-send" />
            </View>
          </>
        )}
        {step === "sent" && (
          <>
            <Text style={{ color: t.text, fontSize: 15 }} testID="message-report-thanks">
              Thanks for telling us. A moderator will take a look.
            </Text>
            <Button title="Done" onPress={onClose} testID="message-report-done" />
          </>
        )}
      </View>
    </Modal>
  );
}
