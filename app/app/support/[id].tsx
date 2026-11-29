import { useCallback, useEffect, useState } from "react";
import { Text, View } from "react-native";
import { Stack, useLocalSearchParams, useRouter } from "expo-router";
import { supabase } from "../../lib/supabase";
import { useAuth } from "../../lib/auth";
import { useTheme } from "../../lib/theme";
import { friendlyError } from "../../lib/errors";
import { NO_LINKS_MESSAGE, containsLink } from "../../lib/safety";
import { timeAgo } from "../../lib/play";
import { Body, Button, Card, ErrorText, Field, Loading, Screen } from "../../components/ui";

type Msg = { id: number; body: string; from_staff: boolean; created_at: string };
type TicketRow = { id: number; user_id: string; subject: string; status: "open" | "closed"; profiles: { display_name: string } | null };

/**
 * One support conversation. Players see their own; admins see any, reply as
 * "Support", and can close or reopen it.
 */
export default function SupportThread() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const ticketId = Number(id);
  const t = useTheme();
  const router = useRouter();
  const { session } = useAuth();
  const [ticket, setTicket] = useState<TicketRow | null>(null);
  const [messages, setMessages] = useState<Msg[]>([]);
  const [text, setText] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const staffView = !!ticket && ticket.user_id !== session?.user.id; // an admin looking at someone's ticket

  const load = useCallback(async () => {
    const [{ data: tk }, { data: msgs }] = await Promise.all([
      supabase.from("support_tickets").select("id, user_id, subject, status, profiles(display_name)").eq("id", ticketId).single(),
      supabase.from("support_messages").select("id, body, from_staff, created_at").eq("ticket_id", ticketId).order("created_at"),
    ]);
    setTicket(tk as unknown as TicketRow);
    setMessages((msgs as Msg[]) ?? []);
  }, [ticketId]);

  useEffect(() => {
    load();
    const ch = supabase
      .channel(`support-${ticketId}-${Math.random().toString(36).slice(2)}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "support_messages", filter: `ticket_id=eq.${ticketId}` }, load)
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "support_tickets", filter: `id=eq.${ticketId}` }, load)
      .subscribe();
    return () => {
      supabase.removeChannel(ch);
    };
  }, [ticketId, load]);

  async function send() {
    setError("");
    if (!staffView && containsLink(text)) return setError(NO_LINKS_MESSAGE.replace("in chat", "here"));
    setBusy(true);
    const { error } = await supabase.rpc("reply_support", { ticket: ticketId, body: text.trim() });
    setBusy(false);
    if (error) return setError(friendlyError(error));
    setText("");
    load();
  }

  async function setStatus(status: "open" | "closed") {
    const { error } = await supabase.rpc("set_ticket_status", { ticket: ticketId, new_status: status });
    if (error) return setError(friendlyError(error));
    load();
  }

  if (!ticket) return <Loading />;
  const playerName = staffView ? ticket.profiles?.display_name ?? "Player" : "You";

  return (
    <Screen>
      <Stack.Screen options={{ title: ticket.subject }} />
      {staffView && (
        <Card style={{ gap: 8 }}>
          <Body>
            From <Text style={{ fontWeight: "700" }}>{ticket.profiles?.display_name}</Text> · {ticket.status === "open" ? "Open" : "Closed"}
          </Body>
          <View style={{ flexDirection: "row", gap: 8, flexWrap: "wrap" }}>
            <Button small kind="secondary" title="View account" onPress={() => router.push(`/admin/user/${ticket.user_id}`)} testID="ticket-account" />
            {ticket.status === "open" ? (
              <Button small kind="secondary" title="Close" onPress={() => setStatus("closed")} testID="ticket-close" />
            ) : (
              <Button small kind="secondary" title="Reopen" onPress={() => setStatus("open")} testID="ticket-reopen" />
            )}
          </View>
        </Card>
      )}
      {messages.map((m) => {
        const mine = staffView ? m.from_staff : !m.from_staff;
        return (
          <View key={m.id} style={{ alignSelf: mine ? "flex-end" : "flex-start", maxWidth: "88%", gap: 2 }} testID="support-message">
            <Text style={{ color: t.muted, fontSize: 12, textAlign: mine ? "right" : "left" }}>
              {m.from_staff ? "Support" : playerName} · {timeAgo(m.created_at)}
            </Text>
            <View style={{ backgroundColor: mine ? t.selectedWord : t.card, borderColor: t.line, borderWidth: 1, borderRadius: 12, padding: 10 }}>
              <Text style={{ color: t.text, fontSize: 15 }}>{m.body}</Text>
            </View>
          </View>
        );
      })}
      {!staffView && ticket.status === "closed" && <Body muted style={{ fontSize: 14 }}>This conversation is closed. Writing again reopens it.</Body>}
      <Field
        label={staffView ? "Reply as Support" : "Reply"}
        value={text}
        onChangeText={setText}
        multiline
        maxLength={4000}
        style={{ minHeight: 80, textAlignVertical: "top" }}
        testID="support-reply"
      />
      <Button title="Send" onPress={send} busy={busy} disabled={!text.trim()} testID="support-reply-send" />
      <ErrorText>{error}</ErrorText>
    </Screen>
  );
}
