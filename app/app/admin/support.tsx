import { useCallback, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { useFocusEffect, useRouter } from "expo-router";
import { supabase } from "../../lib/supabase";
import { useTheme } from "../../lib/theme";
import { friendlyError } from "../../lib/errors";
import { timeAgo } from "../../lib/play";
import { useAdminAccess, type Ticket } from "../../lib/admin";
import { Body, Chips, ErrorText, Loading, Screen } from "../../components/ui";
import { adminGate } from "../../components/AdminBits";

type Status = "open" | "closed" | "all";

/** Support inbox: newest activity first. Open a conversation to reply. */
export default function AdminSupport() {
  const t = useTheme();
  const router = useRouter();
  const access = useAdminAccess();
  const isAdmin = access === "ok";
  const [status, setStatus] = useState<Status>("open");
  const [tickets, setTickets] = useState<Ticket[] | null>(null);
  const [error, setError] = useState("");

  useFocusEffect(
    useCallback(() => {
      if (!isAdmin) return;
      supabase.rpc("admin_tickets", { want_status: status }).then(({ data, error }) => (error ? setError(friendlyError(error)) : setTickets(data as Ticket[])));
    }, [isAdmin, status]),
  );

  const gate = adminGate(access);
  if (gate) return gate;

  return (
    <Screen>
      <Chips<Status>
        options={[
          { value: "open", label: "Open" },
          { value: "closed", label: "Closed" },
          { value: "all", label: "All" },
        ]}
        value={status}
        onChange={(s) => (setTickets(null), setStatus(s))}
      />
      <ErrorText>{error}</ErrorText>
      {tickets === null ? (
        <Body muted>Loading…</Body>
      ) : tickets.length === 0 ? (
        <Body muted>{status === "open" ? "Nothing waiting. 🎉" : "No conversations."}</Body>
      ) : (
        tickets.map((tk) => (
          <Pressable
            key={tk.id}
            onPress={() => router.push(`/support/${tk.id}`)}
            accessibilityRole="button"
            testID={`ticket-${tk.id}`}
            style={({ pressed }) => ({ padding: 12, borderRadius: 12, borderWidth: 1, borderColor: t.line, backgroundColor: t.card, opacity: pressed ? 0.8 : 1, gap: 4 })}
          >
            <View style={{ flexDirection: "row", justifyContent: "space-between", gap: 8 }}>
              <Text style={{ color: t.text, fontSize: 16, fontWeight: "700", flex: 1 }} numberOfLines={1}>{tk.subject}</Text>
              <Text style={{ color: t.muted, fontSize: 13 }}>{timeAgo(tk.updated_at)}</Text>
            </View>
            <Text style={{ color: t.muted, fontSize: 13 }} numberOfLines={1}>{tk.display_name} · {tk.email}</Text>
            <Text style={{ color: t.text, fontSize: 14 }} numberOfLines={2}>
              {tk.last_from_staff ? <Text style={{ color: t.muted }}>You replied: </Text> : null}
              {tk.last_body}
            </Text>
            {!tk.last_from_staff && tk.status === "open" && <Text style={{ color: t.accent, fontSize: 13, fontWeight: "700" }}>Waiting for a reply</Text>}
          </Pressable>
        ))
      )}
    </Screen>
  );
}
