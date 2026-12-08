import { useCallback, useState } from "react";
import { Text, View } from "react-native";
import { useFocusEffect } from "expo-router";
import { supabase } from "../../lib/supabase";
import { useTheme } from "../../lib/theme";
import { friendlyError } from "../../lib/errors";
import { timeAgo } from "../../lib/play";
import { useAdminAccess } from "../../lib/admin";
import { Body, Button, Card, ErrorText, Field, Heading, Screen } from "../../components/ui";
import { adminGate } from "../../components/AdminBits";

type Review = {
  answer: string;
  clue: string;
  rated_difficulty: number;
  current_difficulty: number;
  plays: number;
  help_rate: number;
  hinted: number;
  checked: number;
  revealed: number;
  puzzles: number;
  flagged: boolean;
  reports: number;
  report_reasons: string[];
  report_notes: string[];
};
const REASON: Record<string, string> = { wrong: "doesn't fit", unclear: "unclear", typo: "typo", unkind: "unkind", other: "other" };
type Change = { id: number; answer: string; clue: string; from_difficulty: number | null; to_difficulty: number | null; plays: number | null; help_rate: number | null; reason: string; new_clue: string | null; created_at: string };

const LEVEL = ["", "easy", "medium", "hard"];
const pct = (n: number | null) => (n == null ? "" : `${Math.round(n * 100)}%`);

function ReviewRow({ r, onDone }: { r: Review; onDone: () => void }) {
  const t = useTheme();
  const [text, setText] = useState("");
  const [level, setLevel] = useState(3);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");

  async function run(key: string, fn: string, args: Record<string, unknown>) {
    setError("");
    setBusy(key);
    const { error } = await supabase.rpc(fn, args);
    setBusy("");
    if (error) return setError(friendlyError(error));
    onDone();
  }

  return (
    <View style={{ borderTopWidth: 1, borderTopColor: t.line, paddingVertical: 12, gap: 8 }} testID={`review-${r.answer}`}>
      <Text style={{ color: t.text, fontSize: 16 }}>
        <Text style={{ fontWeight: "800", letterSpacing: 1 }}>{r.answer}</Text>  “{r.clue}”
      </Text>
      <Text style={{ color: t.muted, fontSize: 13 }}>
        {r.flagged && <Text style={{ color: t.accent, fontWeight: "700" }}>Flagged by staff · </Text>}
        {r.reports > 0 && (
          <Text style={{ color: t.accent, fontWeight: "700" }} testID={`reports-${r.answer}`}>
            Reported by {r.reports} player{r.reports === 1 ? "" : "s"} ({r.report_reasons.map((x) => REASON[x] ?? x).join(", ")}) ·{" "}
          </Text>
        )}
        {r.plays === 0 ? "No finished plays yet" : `${pct(r.help_rate)} of ${r.plays} plays needed help (${r.hinted} hints, ${r.checked} checks, ${r.revealed} reveals)`} · written as {LEVEL[r.rated_difficulty]},
        now {LEVEL[r.current_difficulty]} · in {r.puzzles} puzzle{r.puzzles === 1 ? "" : "s"}
      </Text>
      {r.report_notes.map((n, i) => (
        <Text key={i} style={{ color: t.text, fontSize: 13, fontStyle: "italic" }}>
          “{n}”
        </Text>
      ))}
      <Field label="Rewrite it" value={text} onChangeText={setText} placeholder="A fairer clue" maxLength={80} testID={`rewrite-${r.answer}`} />
      <View style={{ flexDirection: "row", gap: 8, flexWrap: "wrap" }}>
        {[1, 2, 3].map((d) => (
          <Button key={d} small kind={level === d ? "primary" : "secondary"} title={LEVEL[d]} onPress={() => setLevel(d)} />
        ))}
        <Button
          small
          title="Save new clue"
          disabled={!text.trim()}
          busy={busy === "rewrite"}
          onPress={() => run("rewrite", "admin_rewrite_clue", { the_answer: r.answer, the_clue: r.clue, new_clue: text, difficulty: level })}
          testID={`save-rewrite-${r.answer}`}
        />
        <Button
          small
          kind="secondary"
          title="Keep it (hard, more points)"
          busy={busy === "keep"}
          onPress={() => run("keep", "admin_keep_clue", { the_answer: r.answer, the_clue: r.clue, difficulty: 3 })}
          testID={`keep-${r.answer}`}
        />
      </View>
      <ErrorText>{error}</ErrorText>
    </View>
  );
}

/** Clues players struggle with, and how ratings have changed from play data. */
export default function AdminClues() {
  const t = useTheme();
  const access = useAdminAccess("clue_editor");
  const [review, setReview] = useState<Review[] | null>(null);
  const [changes, setChanges] = useState<Change[]>([]);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    const [r, c] = await Promise.all([supabase.rpc("admin_clue_review"), supabase.rpc("admin_clue_changes", { lim: 50 })]);
    if (r.error) return setError(friendlyError(r.error));
    setReview(r.data as Review[]);
    setChanges((c.data as Change[]) ?? []);
  }, []);
  useFocusEffect(
    useCallback(() => {
      if (access === "ok") load();
    }, [access, load]),
  );

  const gate = adminGate(access);
  if (gate) return gate;

  const describe = (c: Change) =>
    c.reason === "admin_rewrite"
      ? `rewritten as “${c.new_clue}” (${LEVEL[c.to_difficulty ?? 2]})`
      : c.reason === "admin_keep"
        ? `kept as ${LEVEL[c.to_difficulty ?? 2]}`
        : `${LEVEL[c.from_difficulty ?? 2]} → ${LEVEL[c.to_difficulty ?? 2]} (${pct(c.help_rate)} of ${c.plays} plays needed help)`;

  return (
    <Screen>
      <Card>
        <Heading>How clue ratings work</Heading>
        <Body muted style={{ fontSize: 14 }}>
          Every finished puzzle records whether players needed a hint, check or reveal on each clue. Once a clue has 20 plays, it's rated by that each
          night: up to 15% needing help is easy, up to 35% medium, more is hard. Harder clues are worth more points from then on. Clues that more than 60% of
          players need help with show here, along with any clue players reported (from Help) or staff flagged from a puzzle (the flag in the clue bar): rewrite them, or keep them.
        </Body>
      </Card>
      <Card>
        <Heading>Clues to review</Heading>
        <ErrorText>{error}</ErrorText>
        {review === null ? <Body muted>Loading…</Body> : review.length === 0 ? <Body muted testID="no-reviews">Nothing to review. 🎉</Body> : review.map((r) => <ReviewRow key={`${r.answer}|${r.clue}`} r={r} onDone={load} />)}
      </Card>
      <Card>
        <Heading>Recent rating changes</Heading>
        {changes.length === 0 ? (
          <Body muted>None yet.</Body>
        ) : (
          changes.map((c) => (
            <Text key={c.id} style={{ color: t.text, fontSize: 14, paddingVertical: 3 }}>
              <Text style={{ fontWeight: "700" }}>{c.answer}</Text> “{c.clue}”: {describe(c)} <Text style={{ color: t.muted }}>· {timeAgo(c.created_at)}</Text>
            </Text>
          ))
        )}
      </Card>
    </Screen>
  );
}
