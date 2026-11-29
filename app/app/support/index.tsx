import { useCallback, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { useFocusEffect, useRouter } from "expo-router";
import { supabase } from "../../lib/supabase";
import { useTheme } from "../../lib/theme";
import { friendlyError } from "../../lib/errors";
import { NO_LINKS_MESSAGE, containsLink } from "../../lib/safety";
import { timeAgo } from "../../lib/play";
import { Body, Button, Card, ErrorText, Field, Heading, Screen } from "../../components/ui";

type MyTicket = { id: number; subject: string; status: "open" | "closed"; updated_at: string };

/** Write to support, and see earlier conversations. */
export default function Support() {
  const t = useTheme();
  const router = useRouter();
  const [tickets, setTickets] = useState<MyTicket[]>([]);
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    supabase
      .from("support_tickets")
      .select("id, subject, status, updated_at")
      .order("updated_at", { ascending: false })
      .then(({ data }) => setTickets((data as MyTicket[]) ?? []));
  }, []);
  useFocusEffect(load);

  async function send() {
    setError("");
    if (containsLink(subject) || containsLink(body)) return setError(NO_LINKS_MESSAGE.replace("in chat", "here"));
    setBusy(true);
    const { data, error } = await supabase.rpc("contact_support", { subject: subject.trim(), body: body.trim() });
    setBusy(false);
    if (error) return setError(friendlyError(error));
    setSubject("");
    setBody("");
    router.push(`/support/${(data as MyTicket).id}`);
  }

  return (
    <Screen>
      <Card>
        <Heading>Contact support</Heading>
        <Field label="What's it about?" value={subject} onChangeText={setSubject} maxLength={120} placeholder="e.g. My puzzle didn't save" testID="support-subject" />
        <Field
          label="Message"
          value={body}
          onChangeText={setBody}
          maxLength={4000}
          multiline
          style={{ minHeight: 110, textAlignVertical: "top" }}
          placeholder="Tell us what happened"
          testID="support-body"
        />
        <Button title="Send" onPress={send} busy={busy} disabled={!subject.trim() || !body.trim()} testID="support-send" />
        <ErrorText>{error}</ErrorText>
        <Body muted style={{ fontSize: 14 }}>We'll reply here. You'll see it next time you open this page.</Body>
      </Card>
      {tickets.length > 0 && <Heading>Your messages</Heading>}
      {tickets.map((tk) => (
        <Pressable key={tk.id} onPress={() => router.push(`/support/${tk.id}`)} accessibilityRole="button">
          <Card style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
            <View style={{ flex: 1 }}>
              <Text style={{ color: t.text, fontSize: 16, fontWeight: "600" }}>{tk.subject}</Text>
              <Text style={{ color: t.muted, fontSize: 13 }}>{timeAgo(tk.updated_at)}</Text>
            </View>
            <Text style={{ color: tk.status === "open" ? t.accent : t.muted, fontWeight: "600" }}>{tk.status === "open" ? "Open" : "Closed"}</Text>
          </Card>
        </Pressable>
      ))}
    </Screen>
  );
}
