import { useCallback, useState } from "react";
import { Text, View } from "react-native";
import { Stack, useFocusEffect } from "expo-router";
import { supabase } from "../../lib/supabase";
import { useTheme } from "../../lib/theme";
import { friendlyError } from "../../lib/errors";
import { timeAgo } from "../../lib/play";
import { useStaffAccess } from "../../lib/admin";
import { STATUS_LABEL, STATUS_ORDER, supportLine, type AdminFeatureRequest, type FeatureStatus } from "../../lib/features";
import { Body, Button, Card, Chips, ErrorText, Field, Heading, Loading, Screen } from "../../components/ui";
import { adminGate } from "../../components/AdminBits";

function EditRow({ r, all, onDone }: { r: AdminFeatureRequest; all: AdminFeatureRequest[]; onDone: () => void }) {
  const t = useTheme();
  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState(r.title);
  const [details, setDetails] = useState(r.details ?? "");
  const [note, setNote] = useState(r.staff_note ?? "");
  const [status, setStatus] = useState<FeatureStatus>(r.status);
  const [mergeId, setMergeId] = useState("");
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");

  async function save(over: Partial<{ status: FeatureStatus; hidden: boolean }> = {}, which = "save") {
    setBusy(which);
    setError("");
    const { error } = await supabase.rpc("admin_update_feature_request", {
      r: r.id,
      the_title: title,
      the_details: details,
      the_status: over.status ?? status,
      the_note: note,
      is_hidden: over.hidden ?? r.hidden,
    });
    setBusy("");
    if (error) return setError(friendlyError(error));
    setEditing(false);
    onDone();
  }

  async function merge() {
    const keep = Number(mergeId.replace(/[^0-9]/g, ""));
    if (!keep) return setError("Enter the number of the request to keep.");
    setBusy("merge");
    setError("");
    const { error } = await supabase.rpc("admin_merge_feature_request", { dup: r.id, keep });
    setBusy("");
    if (error) return setError(friendlyError(error));
    onDone();
  }

  const mergedTitle = r.merged_into ? all.find((x) => x.id === r.merged_into)?.title : null;
  return (
    <View style={{ borderTopWidth: 1, borderTopColor: t.line, paddingVertical: 12, gap: 6, opacity: r.hidden ? 0.6 : 1 }} testID={`admin-feature-${r.id}`}>
      <Text style={{ color: t.text, fontSize: 16, fontWeight: "600" }}>
        #{r.id} {r.title}
      </Text>
      <Text style={{ color: t.muted, fontSize: 13 }}>
        <Text style={{ color: r.status === "review" ? t.accent : t.muted, fontWeight: "600" }}>{STATUS_LABEL[r.status]}</Text>
        {r.hidden ? (r.merged_into ? ` · merged into #${r.merged_into}${mergedTitle ? ` (${mergedTitle})` : ""}` : " · hidden") : ""}
        {" · "}
        {supportLine(r)} · from {r.author_name ?? "a deleted account"} {timeAgo(r.created_at)}
      </Text>
      {r.details ? <Text style={{ color: t.text, fontSize: 14 }}>{r.details}</Text> : null}
      {r.staff_note ? <Text style={{ color: t.accent, fontSize: 13 }}>Note to players: {r.staff_note}</Text> : null}
      {r.updated_by_name && <Text style={{ color: t.muted, fontSize: 12 }}>Last changed by {r.updated_by_name} {timeAgo(r.updated_at)}</Text>}

      {!editing ? (
        <View style={{ flexDirection: "row", gap: 8, flexWrap: "wrap" }}>
          {r.status === "review" && !r.hidden && (
            <Button small title="Approve" busy={busy === "approve"} onPress={() => save({ status: "open" }, "approve")} testID={`admin-feature-approve-${r.id}`} />
          )}
          <Button small kind="secondary" title="Edit" onPress={() => setEditing(true)} testID={`admin-feature-edit-${r.id}`} />
          {!r.merged_into && (
            <Button
              small
              kind={r.hidden ? "secondary" : "danger"}
              title={r.hidden ? "Show again" : "Hide"}
              busy={busy === "hide"}
              onPress={() => save({ hidden: !r.hidden }, "hide")}
              testID={`admin-feature-hide-${r.id}`}
            />
          )}
        </View>
      ) : (
        <View style={{ gap: 8 }}>
          <Field label="Title" value={title} onChangeText={setTitle} maxLength={80} testID={`admin-feature-title-${r.id}`} />
          <Field label="Details" value={details} onChangeText={setDetails} maxLength={500} multiline style={{ minHeight: 60, textAlignVertical: "top" }} />
          <Chips options={STATUS_ORDER.map((s) => ({ value: s, label: STATUS_LABEL[s] }))} value={status} onChange={setStatus} testID={`admin-feature-status-${r.id}`} />
          <Field label="Note players see (optional)" value={note} onChangeText={setNote} maxLength={300} placeholder="e.g. Coming in the next update" testID={`admin-feature-note-${r.id}`} />
          <View style={{ flexDirection: "row", gap: 8, flexWrap: "wrap" }}>
            <Button small title="Save" busy={busy === "save"} onPress={() => save()} testID={`admin-feature-save-${r.id}`} />
            <Button small kind="secondary" title="Cancel" onPress={() => setEditing(false)} />
          </View>
          {!r.merged_into && (
            <View style={{ flexDirection: "row", gap: 8, alignItems: "flex-end" }}>
              <View style={{ flex: 1 }}>
                <Field label="Duplicate? Merge into request #" value={mergeId} onChangeText={setMergeId} keyboardType="number-pad" placeholder="e.g. 12" />
              </View>
              <Button small kind="secondary" title="Merge" busy={busy === "merge"} onPress={merge} />
            </View>
          )}
        </View>
      )}
      <ErrorText>{error}</ErrorText>
    </View>
  );
}

/** Feature requests for moderators and admins: approve, edit, merge, hide, set status. */
export default function AdminFeatures() {
  const { access } = useStaffAccess("moderator");
  const [rows, setRows] = useState<AdminFeatureRequest[] | null>(null);
  const [show, setShow] = useState<"review" | "active" | "finished" | "hidden">("review");
  const [error, setError] = useState("");

  const load = useCallback(() => {
    if (access !== "ok") return;
    supabase.rpc("admin_feature_requests").then(({ data, error }) => {
      if (error) return setError(friendlyError(error));
      setRows((data as AdminFeatureRequest[]) ?? []);
    });
  }, [access]);
  useFocusEffect(load);

  const gate = adminGate(access);
  if (gate) return gate;

  const all = rows ?? [];
  const pick = {
    review: all.filter((r) => !r.hidden && r.status === "review"),
    active: all.filter((r) => !r.hidden && ["open", "planned", "in_progress"].includes(r.status)),
    finished: all.filter((r) => !r.hidden && ["done", "declined"].includes(r.status)),
    hidden: all.filter((r) => r.hidden),
  };
  const shown = pick[show];

  return (
    <Screen>
      <Stack.Screen options={{ title: "Feature requests" }} />
      <Card>
        <Heading>Feature requests</Heading>
        <Body muted style={{ fontSize: 14 }}>
          New ideas wait here until you approve them, so the public list stays friendly. Ranked by money donated toward each idea, then votes.
          Donations switch on once payments are connected.
        </Body>
        <Chips
          options={[
            { value: "review", label: `To review (${pick.review.length})` },
            { value: "active", label: `On the list (${pick.active.length})` },
            { value: "finished", label: `Done / not planned (${pick.finished.length})` },
            { value: "hidden", label: `Hidden (${pick.hidden.length})` },
          ]}
          value={show}
          onChange={setShow}
          testID="admin-feature-filter"
        />
        <ErrorText>{error}</ErrorText>
        {!rows ? (
          <Loading />
        ) : shown.length === 0 ? (
          <Body muted testID="admin-features-empty">
            Nothing here.
          </Body>
        ) : (
          shown.map((r) => <EditRow key={`${r.id}-${r.updated_at}`} r={r} all={all} onDone={load} />)
        )}
      </Card>
    </Screen>
  );
}
