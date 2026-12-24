import { useCallback, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { useFocusEffect } from "expo-router";
import { supabase } from "../lib/supabase";
import { useTheme } from "../lib/theme";
import { friendlyError } from "../lib/errors";
import { containsLink } from "../lib/safety";
import { STATUS_LABEL, isActive, supportLine, type FeatureRequest } from "../lib/features";
import { Body, Button, Card, Chips, ErrorText, Field, Heading, Loading, Screen } from "../components/ui";

function Row({ r, onChanged }: { r: FeatureRequest; onChanged: (r: FeatureRequest) => void }) {
  const t = useTheme();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [open, setOpen] = useState(false);
  const canVote = isActive(r.status);

  async function toggle() {
    setBusy(true);
    setError("");
    const want = !r.i_voted;
    const { data, error } = await supabase.rpc("vote_feature_request", { r: r.id, want });
    setBusy(false);
    if (error) return setError(friendlyError(error));
    onChanged({ ...r, i_voted: want, votes: Number(data) });
  }

  const statusColor = r.status === "done" ? t.success : r.status === "in_progress" || r.status === "planned" ? t.accent : t.muted;
  return (
    <View style={{ borderTopWidth: 1, borderTopColor: t.line, paddingVertical: 12, flexDirection: "row", gap: 12 }} testID={`feature-${r.id}`}>
      <Pressable
        onPress={toggle}
        disabled={!canVote || busy}
        accessibilityRole="button"
        accessibilityLabel={r.i_voted ? "Take back your vote" : "Vote for this"}
        testID={`feature-vote-${r.id}`}
        style={{
          width: 56,
          alignItems: "center",
          paddingVertical: 6,
          borderRadius: 10,
          borderWidth: 1,
          borderColor: r.i_voted ? t.accent : t.line,
          backgroundColor: r.i_voted ? t.accent : "transparent",
          opacity: canVote ? 1 : 0.5,
        }}
      >
        <Text style={{ color: r.i_voted ? t.accentText : t.text, fontSize: 14 }}>▲</Text>
        <Text style={{ color: r.i_voted ? t.accentText : t.text, fontSize: 16, fontWeight: "700" }} testID={`feature-votes-${r.id}`}>
          {r.votes}
        </Text>
      </Pressable>
      <Pressable style={{ flex: 1, gap: 4 }} onPress={() => setOpen((o) => !o)} accessibilityRole="button">
        <Text style={{ color: t.text, fontSize: 16, fontWeight: "600" }}>{r.title}</Text>
        <Text style={{ color: t.muted, fontSize: 13 }}>
          <Text style={{ color: statusColor, fontWeight: "600" }} testID={`feature-status-${r.id}`}>
            {STATUS_LABEL[r.status]}
          </Text>
          {" · "}
          {supportLine(r)}
          {r.mine ? " · Your idea" : ""}
        </Text>
        {r.status === "review" && <Text style={{ color: t.muted, fontSize: 13 }}>Only you can see this until we've had a look.</Text>}
        {(open || r.staff_note) && r.details ? <Text style={{ color: t.text, fontSize: 14 }}>{r.details}</Text> : null}
        {!open && !r.staff_note && r.details ? (
          <Text style={{ color: t.muted, fontSize: 13 }} numberOfLines={1}>
            {r.details}
          </Text>
        ) : null}
        {r.staff_note ? (
          <Text style={{ color: t.accent, fontSize: 13 }} testID={`feature-note-${r.id}`}>
            From us: {r.staff_note}
          </Text>
        ) : null}
        <ErrorText>{error}</ErrorText>
      </Pressable>
    </View>
  );
}

/**
 * Feature requests: suggest an idea, back other people's ideas, and see
 * what's planned. Ranked by support (donations, then votes).
 */
export default function Features() {
  const [rows, setRows] = useState<FeatureRequest[] | null>(null);
  const [show, setShow] = useState<"active" | "finished">("active");
  const [title, setTitle] = useState("");
  const [details, setDetails] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [sent, setSent] = useState(false);

  const load = useCallback(() => {
    supabase.rpc("feature_requests_list").then(({ data, error }) => {
      if (error) return setError(friendlyError(error));
      setRows((data as FeatureRequest[]) ?? []);
    });
  }, []);
  useFocusEffect(load);

  async function submit() {
    setError("");
    setSent(false);
    if (containsLink(title) || containsLink(details)) return setError("Links and web addresses aren't allowed here.");
    setBusy(true);
    const { error } = await supabase.rpc("submit_feature_request", { the_title: title.trim(), the_details: details.trim() || null });
    setBusy(false);
    if (error) return setError(friendlyError(error));
    setTitle("");
    setDetails("");
    setSent(true);
    load();
  }

  const shown = (rows ?? []).filter((r) => (show === "active" ? r.status === "review" || isActive(r.status) : !isActive(r.status) && r.status !== "review"));

  return (
    <Screen>
      <Card>
        <Heading>Suggest a feature</Heading>
        <Body muted style={{ fontSize: 14 }}>
          What would make the app better for you? Other players can back your idea, and the most wanted ones rise to the top.
        </Body>
        <Field label="Your idea" value={title} onChangeText={setTitle} maxLength={80} placeholder="e.g. A weekly themed puzzle" testID="feature-title" />
        <Field
          label="Details (optional)"
          value={details}
          onChangeText={setDetails}
          maxLength={500}
          multiline
          style={{ minHeight: 80, textAlignVertical: "top" }}
          placeholder="How would it work? Why would it help?"
          testID="feature-details"
        />
        <Button title="Suggest it" onPress={submit} busy={busy} disabled={title.trim().length < 4} testID="feature-submit" />
        <ErrorText>{error}</ErrorText>
        {sent && (
          <Body muted style={{ fontSize: 14 }} testID="feature-sent">
            Thanks! We'll take a quick look, then it goes on the list for everyone to see.
          </Body>
        )}
      </Card>
      <Card>
        <Heading>Ideas from players</Heading>
        <Body muted style={{ fontSize: 14 }}>Tap ▲ to back an idea (tap again to take it back). Tap an idea to read more.</Body>
        <Chips
          options={[
            { value: "active", label: "Wanted" },
            { value: "finished", label: "Done and not planned" },
          ]}
          value={show}
          onChange={setShow}
          testID="feature-filter"
        />
        {!rows ? (
          <Loading />
        ) : shown.length === 0 ? (
          <Body muted testID="features-empty">
            {show === "active" ? "No ideas yet. Be the first!" : "Nothing here yet."}
          </Body>
        ) : (
          shown.map((r) => <Row key={r.id} r={r} onChanged={(nr) => setRows((all) => (all ?? []).map((x) => (x.id === nr.id ? nr : x)))} />)
        )}
      </Card>
    </Screen>
  );
}
