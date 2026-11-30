import { useCallback, useEffect, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { useFocusEffect } from "expo-router";
import { supabase } from "../../lib/supabase";
import { useTheme } from "../../lib/theme";
import { friendlyError } from "../../lib/errors";
import { confirm } from "../../lib/confirm";
import { timeAgo } from "../../lib/play";
import { useAdminAccess } from "../../lib/admin";
import { Body, Button, Card, Chips, ErrorText, Field, Heading, Screen } from "../../components/ui";
import { adminGate } from "../../components/AdminBits";

type Row = { word: string; reason: string | null; added_by_name: string | null; added_at: string; live_puzzles: number };
type Sort = "newest" | "oldest" | "az" | "za";
const SORTS: { value: Sort; label: string }[] = [
  { value: "newest", label: "Newest" },
  { value: "oldest", label: "Oldest" },
  { value: "az", label: "A–Z" },
  { value: "za", label: "Z–A" },
];
function sorted(rows: Row[], sort: Sort) {
  const byTime = (a: Row, b: Row) => a.added_at.localeCompare(b.added_at) || a.word.localeCompare(b.word);
  const byWord = (a: Row, b: Row) => a.word.localeCompare(b.word);
  const cmp = { newest: (a: Row, b: Row) => byTime(b, a), oldest: byTime, az: byWord, za: (a: Row, b: Row) => byWord(b, a) }[sort];
  return [...rows].sort(cmp);
}
const clean = (w: string) => w.toUpperCase().replace(/[^A-Z]/g, "");

/** Words kept out of new puzzles. */
export default function AdminWords() {
  const t = useTheme();
  const access = useAdminAccess();
  const [rows, setRows] = useState<Row[] | null>(null);
  const [search, setSearch] = useState("");
  const [word, setWord] = useState("");
  const [reason, setReason] = useState("");
  const [usage, setUsage] = useState<number | null>(null);
  const [hide, setHide] = useState(true);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [done, setDone] = useState("");
  const [sort, setSort] = useState<Sort>("newest");

  const load = useCallback(async () => {
    const { data, error } = await supabase.rpc("admin_excluded_words", { search });
    if (error) return setError(friendlyError(error));
    setRows(data as Row[]);
  }, [search]);
  useFocusEffect(
    useCallback(() => {
      if (access === "ok") load();
    }, [access, load]),
  );

  // How many live puzzles use the word being typed.
  useEffect(() => {
    setUsage(null);
    const w = clean(word);
    if (access !== "ok" || w.length < 2) return;
    const timer = setTimeout(async () => {
      const { data } = await supabase.rpc("admin_word_usage", { the_word: w });
      setUsage(Number(data ?? 0));
    }, 300);
    return () => clearTimeout(timer);
  }, [word, access]);

  async function add() {
    setError("");
    setDone("");
    setBusy("add");
    const w = clean(word);
    const { data, error } = await supabase.rpc("admin_exclude_word", { the_word: w, reason, hide_puzzles: hide && !!usage });
    setBusy("");
    if (error) return setError(friendlyError(error));
    setDone(`${w} won't be used in new puzzles${Number(data) ? `; ${data} puzzle${data === 1 ? "" : "s"} using it hidden (games already started carry on)` : ""}.`);
    setWord("");
    setReason("");
    load();
  }

  async function remove(w: string) {
    if (!(await confirm(`Allow ${w} again?`, "New puzzles may use it. Puzzles hidden earlier stay hidden.", "Allow"))) return;
    setError("");
    setDone("");
    setBusy(w);
    const { error } = await supabase.rpc("admin_unexclude_word", { the_word: w });
    setBusy("");
    if (error) return setError(friendlyError(error));
    setDone(`${w} can be used again.`);
    load();
  }

  const gate = adminGate(access);
  if (gate) return gate;
  const w = clean(word);

  return (
    <Screen>
      <Card>
        <Heading>Exclude a word</Heading>
        <Body muted style={{ fontSize: 14 }}>
          Excluded words never appear in new puzzles. Use it for anything offensive, too obscure, or just not right for the app. Phrases are written without
          spaces (ICECREAM).
        </Body>
        <Field label="Word" value={word} onChangeText={setWord} autoCapitalize="characters" autoCorrect={false} testID="exclude-word" />
        <Field label="Why (optional, only admins see it)" value={reason} onChangeText={setReason} maxLength={120} testID="exclude-reason" />
        {w.length >= 2 && usage !== null && (
          <Body style={{ fontSize: 14 }} testID="word-usage">
            {usage ? `${usage} puzzle${usage === 1 ? "" : "s"} players can still get use ${w}.` : `No live puzzles use ${w}.`}
          </Body>
        )}
        {!!usage && (
          <Pressable onPress={() => setHide(!hide)} accessibilityRole="checkbox" accessibilityState={{ checked: hide }} style={{ flexDirection: "row", gap: 8, alignItems: "center" }} testID="hide-puzzles">
            <Text style={{ fontSize: 18, color: t.accent }}>{hide ? "☑" : "☐"}</Text>
            <Body style={{ fontSize: 14 }}>Also hide those puzzles (new ones are made to replace them)</Body>
          </Pressable>
        )}
        <Button title="Exclude word" onPress={add} busy={busy === "add"} disabled={w.length < 2} testID="exclude-add" />
        <ErrorText>{error}</ErrorText>
        {done ? <Text style={{ color: t.success, fontWeight: "600" }} testID="exclude-done">{done}</Text> : null}
      </Card>

      <Card>
        <Heading>Excluded words{rows ? ` (${rows.length})` : ""}</Heading>
        <Field label="Search" value={search} onChangeText={setSearch} autoCapitalize="characters" autoCorrect={false} testID="exclude-search" />
        <View style={{ gap: 4 }} testID="exclude-sort">
          <Body muted style={{ fontSize: 13 }}>Sort by</Body>
          <Chips<Sort> options={SORTS} value={sort} onChange={setSort} />
        </View>
        {rows === null ? (
          <Body muted>Loading…</Body>
        ) : rows.length === 0 ? (
          <Body muted>No matches.</Body>
        ) : (
          sorted(rows, sort).map((r) => (
            <View key={r.word} style={{ flexDirection: "row", alignItems: "center", gap: 10, borderTopWidth: 1, borderTopColor: t.line, paddingVertical: 8 }} testID={`excluded-${r.word}`}>
              <View style={{ flex: 1 }}>
                <Text style={{ color: t.text, fontWeight: "700", letterSpacing: 1 }}>{r.word}</Text>
                <Text style={{ color: t.muted, fontSize: 13 }}>
                  {[r.reason, r.added_by_name ? `by ${r.added_by_name}` : null, timeAgo(r.added_at), r.live_puzzles ? `still in ${r.live_puzzles} live puzzle${r.live_puzzles === 1 ? "" : "s"}` : null]
                    .filter(Boolean)
                    .join(" · ")}
                </Text>
              </View>
              <Button small kind="secondary" title="Allow" onPress={() => remove(r.word)} busy={busy === r.word} testID={`allow-${r.word}`} />
            </View>
          ))
        )}
      </Card>
    </Screen>
  );
}
