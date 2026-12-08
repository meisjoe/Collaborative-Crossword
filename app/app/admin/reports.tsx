import { useCallback, useState } from "react";
import { Text, View } from "react-native";
import { Stack, useFocusEffect, useRouter } from "expo-router";
import { supabase } from "../../lib/supabase";
import { useTheme } from "../../lib/theme";
import { friendlyError } from "../../lib/errors";
import { timeAgo } from "../../lib/play";
import { useStaffAccess } from "../../lib/admin";
import { Body, Button, Card, Chips, ErrorText, Heading, Loading, Screen } from "../../components/ui";
import { adminGate } from "../../components/AdminBits";

type Report = {
  message_id: number | null;
  body: string;
  sent_at: string | null;
  still_there: boolean;
  group_name: string | null;
  reported_user: string | null;
  reported_name: string | null;
  user_banned: boolean;
  user_open_reports: number;
  reports: number;
  reasons: string[];
  notes: string[];
  reporters: string[];
  first_reported: string;
  status: "open" | "removed" | "dismissed";
  handled_by_name: string | null;
  handled_at: string | null;
  can_act: boolean;
};
const REASON: Record<string, string> = { mean: "mean or bullying", inappropriate: "not family friendly", spam: "spam", other: "something else" };

function ReportRow({ r, onDone }: { r: Report; onDone: () => void }) {
  const t = useTheme();
  const router = useRouter();
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const key = r.message_id ?? 0;

  async function handle(action: "remove" | "dismiss") {
    setBusy(action);
    setError("");
    const { error } = await supabase.rpc("admin_handle_chat_report", { m: r.message_id, action });
    setBusy("");
    if (error) return setError(friendlyError(error));
    onDone();
  }

  return (
    <View style={{ borderTopWidth: 1, borderTopColor: t.line, paddingVertical: 12, gap: 6 }} testID={`chat-report-${key}`}>
      <Text style={{ color: t.muted, fontSize: 13 }}>
        <Text style={{ color: t.text, fontWeight: "700" }}>{r.reported_name ?? "Deleted account"}</Text>
        {r.user_banned ? " (banned)" : ""} in {r.group_name ?? "a deleted group"}
        {r.sent_at ? ` · sent ${timeAgo(r.sent_at)}` : ""}
      </Text>
      <Text style={{ color: t.text, fontSize: 16 }}>“{r.body}”</Text>
      <Text style={{ color: t.accent, fontSize: 13, fontWeight: "600" }}>
        Reported by {r.reports} ({r.reasons.map((x) => REASON[x] ?? x).join(", ")}) · first {timeAgo(r.first_reported)}
      </Text>
      {r.notes.map((n, i) => (
        <Text key={i} style={{ color: t.text, fontSize: 13, fontStyle: "italic" }}>
          “{n}”
        </Text>
      ))}
      {r.user_open_reports > 1 && (
        <Text style={{ color: t.muted, fontSize: 13 }} testID={`chat-report-others-${key}`}>
          {r.user_open_reports} of their messages are waiting for review.
        </Text>
      )}
      {r.status === "open" && !r.can_act ? (
        <Text style={{ color: t.muted, fontSize: 13 }} testID={`chat-report-cannot-${key}`}>
          This is about a staff member at your level or above (or you). An admin will handle it.
        </Text>
      ) : r.status === "open" ? (
        <View style={{ flexDirection: "row", gap: 8, flexWrap: "wrap" }}>
          {r.still_there && (
            <Button small title="Remove message" busy={busy === "remove"} onPress={() => handle("remove")} testID={`chat-report-remove-${key}`} />
          )}
          <Button small kind="secondary" title={r.still_there ? "Leave it (dismiss)" : "Done"} busy={busy === "dismiss"} onPress={() => handle("dismiss")} testID={`chat-report-dismiss-${key}`} />
          {r.reported_user && (
            <Button small kind="secondary" title="Open their account" onPress={() => router.push(`/admin/user/${r.reported_user}`)} testID={`chat-report-user-${key}`} />
          )}
        </View>
      ) : (
        <Text style={{ color: t.muted, fontSize: 13 }}>
          {r.status === "removed" ? "Removed" : "Dismissed"} by {r.handled_by_name ?? "staff"}
          {r.handled_at ? ` ${timeAgo(r.handled_at)}` : ""}
        </Text>
      )}
      <ErrorText>{error}</ErrorText>
    </View>
  );
}

/** Chat messages players reported, for moderators and admins. */
export default function AdminChatReports() {
  const { access } = useStaffAccess("moderator");
  const [show, setShow] = useState<"open" | "all">("open");
  const [rows, setRows] = useState<Report[] | null>(null);
  const [error, setError] = useState("");

  const load = useCallback(() => {
    if (access !== "ok") return;
    supabase.rpc("admin_chat_reports", { include_handled: show === "all" }).then(({ data, error }) => {
      if (error) return setError(friendlyError(error));
      setRows(data as Report[]);
    });
  }, [access, show]);
  useFocusEffect(load);

  const gate = adminGate(access);
  if (gate) return gate;

  return (
    <Screen>
      <Stack.Screen options={{ title: "Chat reports" }} />
      <Card>
        <Heading>Reported messages</Heading>
        <Body muted style={{ fontSize: 14 }}>
          Players report messages from their group chat. Remove a message to take it out of the chat for everyone, or leave it. To ban someone, open
          their account.
        </Body>
        <Chips options={[{ value: "open", label: "Waiting" }, { value: "all", label: "All, with handled" }]} value={show} onChange={setShow} />
        <ErrorText>{error}</ErrorText>
        {!rows ? (
          <Loading />
        ) : rows.length === 0 ? (
          <Body muted testID="chat-reports-empty">
            Nothing waiting. 🎉
          </Body>
        ) : (
          rows.map((r) => <ReportRow key={`${r.message_id}-${r.reported_user}`} r={r} onDone={load} />)
        )}
      </Card>
    </Screen>
  );
}
