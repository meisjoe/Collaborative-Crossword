import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Platform, Pressable, ScrollView, Text, View } from "react-native";
import { Stack, useLocalSearchParams } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Ionicons from "@expo/vector-icons/Ionicons";
import { supabase } from "../../lib/supabase";
import { useAuth } from "../../lib/auth";
import { useTheme } from "../../lib/theme";
import { friendlyError } from "../../lib/errors";
import { FALLBACK_COLORS, LETTER_GAME, showWord, type LetterFind, type LetterState, type SubmitResult } from "../../lib/letters";
import { Body, ErrorText, Loading } from "../../components/ui";
import { LetterStreak, type LetterToday } from "../../components/LetterSet";

type Toast = { text: string; good: boolean; key: number };

/**
 * A Letter Set game: seven letter tiles; find every common word of 4 to 7
 * letters made from them (plurals and other forms count), each tile used once per word. Words are checked on the server.
 * In a group, everyone shares one list and finds show up live.
 */
export default function LetterGame() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { session } = useAuth();
  const me = session?.user.id;
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const [state, setState] = useState<LetterState | null>(null);
  const [error, setError] = useState("");
  const [word, setWord] = useState("");
  const [order, setOrder] = useState<string[]>([]);
  const [toast, setToast] = useState<Toast | null>(null);
  const [busy, setBusy] = useState(false);
  // Today's letters: the streak and today's progress toward keeping it.
  const [today, setToday] = useState<LetterToday | null>(null);
  const loadToday = useCallback(() => supabase.rpc("my_letter_today").then(({ data }) => data && setToday(data as LetterToday)), []);

  const load = useCallback(async () => {
    const { data, error } = await supabase.rpc("letter_game_state", { gm: id });
    if (error) return setError(friendlyError(error));
    const s = data as LetterState;
    setState(s);
    if (s.daily) loadToday();
    setOrder((o) => (o.length ? o : s.letters.split("")));
  }, [id, loadToday]);

  // Live: finds from other players, and the game finishing.
  useEffect(() => {
    load();
    const ch = supabase
      .channel(`letters-${id}-${Math.random().toString(36).slice(2)}`)
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "letter_finds", filter: `game_id=eq.${id}` }, ({ new: f }) => {
        setState((s) => (s && !s.finds.some((x) => x.word === (f as LetterFind).word) ? { ...s, finds: [...s.finds, f as LetterFind] } : s));
        load(); // puts the new word in its alphabetical slot
      })
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "letter_hints", filter: `game_id=eq.${id}` }, () => load())
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "letter_games", filter: `id=eq.${id}` }, ({ new: g }) =>
        setState((s) => (s ? { ...s, completed_at: (g as { completed_at: string | null }).completed_at } : s)),
      )
      .subscribe();
    return () => {
      supabase.removeChannel(ch);
    };
  }, [id, load]);

  // Each player's color: their group color, else a steady fallback.
  const colorOf = useMemo(() => {
    const map: Record<string, string> = {};
    state?.players.forEach((p, i) => (map[p.id] = p.color ?? FALLBACK_COLORS[i % FALLBACK_COLORS.length]));
    return (uid: string | null) => (uid && map[uid]) || t.muted;
  }, [state?.players, t.muted]);
  const nameOf = (uid: string | null) => (uid === me ? "You" : state?.players.find((p) => p.id === uid)?.name ?? "Someone");
  const myColor = me ? colorOf(me) : t.accent;

  const say = (text: string, good: boolean) => setToast({ text, good, key: Date.now() });
  useEffect(() => {
    if (!toast) return;
    const h = setTimeout(() => setToast(null), 2200);
    return () => clearTimeout(h);
  }, [toast]);

  const finished = !!state?.completed_at;
  // Each tile can be used once per word: a used letter can't be added again.
  const add = (c: string) => !finished && setWord((w) => (w.includes(c) || w.length >= (state?.letters.length ?? 8) ? w : w + c));
  const back = () => setWord((w) => w.slice(0, -1));
  const clear = () => setWord("");
  const shuffle = () => setOrder((o) => [...o].sort(() => Math.random() - 0.5));

  // Stuck: show one more letter of a missing word each tap (shared with the group).
  const hint = async (len: number, idx: number) => {
    if (!state) return;
    const { data, error } = await supabase.rpc("letter_hint", { gm: state.id, len, idx });
    if (error) return say(friendlyError(error), false);
    if ((data as { result: string }).result === "already_found") say("Someone just found that one", true);
    load();
  };

  const submit = useCallback(async () => {
    if (!state || busy || !word) return;
    if (word.length < 4) return say("Words need at least 4 letters", false);
    setBusy(true);
    const { data, error } = await supabase.rpc("letter_submit", { gm: state.id, w: word });
    setBusy(false);
    if (error) return say(friendlyError(error), false);
    const r = data as SubmitResult;
    if (r.result === "found" || r.result === "bonus") {
      const f: LetterFind = { word: r.word, user_id: me ?? null, points: r.points ?? 0, bonus: r.result === "bonus", found_at: new Date().toISOString() };
      setState((s) => (s && !s.finds.some((x) => x.word === f.word) ? { ...s, finds: [...s.finds, f] } : s));
      say(`${r.result === "bonus" ? "Bonus word! " : ""}+${r.points} ${showWord(r.word).toUpperCase()}`, true);
      setWord("");
      load(); // picks up the game finishing
    } else if (r.result === "already") {
      say(r.by === me ? `You already found ${r.word}` : `${nameOf(r.by ?? null)} already found ${r.word}`, false);
      setWord("");
    } else if (r.result === "bad_letters") say("Use each letter once", false);
    else if (r.result === "not_a_word") {
      say(`${r.word} isn't in the word list`, false);
      setWord("");
    } else if (r.result === "finished") say("Every word is found!", true);
    else say("Words need at least 4 letters", false);
  }, [state, busy, word, me, load]);

  // Typing on a computer keyboard works too.
  useEffect(() => {
    if (Platform.OS !== "web" || !state) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const k = e.key.toUpperCase();
      if (k === "ENTER") submit();
      else if (k === "BACKSPACE") back();
      else if (k.length === 1 && state.letters.includes(k)) add(k);
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [state, submit]);

  if (error) return <View style={{ flex: 1, padding: 16, backgroundColor: t.bg }}><ErrorText>{error}</ErrorText></View>;
  if (!state) return <Loading />;

  const required = state.finds.filter((f) => !f.bonus);
  const bonus = state.finds.filter((f) => f.bonus);
  const points = state.finds.reduce((n, f) => n + f.points, 0);
  const byLength = Object.keys(state.counts).map(Number).sort((a, b) => a - b);
  const group = !!state.group_id;
  const perPlayer = state.players
    .map((p) => ({ ...p, n: state.finds.filter((f) => f.user_id === p.id && !f.bonus).length }))
    .filter((p) => group || p.id === me);
  // The latest find by someone else, for the live line in a group.
  const latestOther = [...state.finds].reverse().find((f) => f.user_id !== me);
  const subtitle = `${group ? state.group_name : "Solo"} · ${state.daily ? "Today's letters" : "Extra letters"}`;

  return (
    <View style={{ flex: 1, backgroundColor: t.bg }}>
      <Stack.Screen options={{ title: LETTER_GAME }} />
      <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: 12, gap: 6 }} testID="letters-list">
        <Body muted style={{ fontSize: 14 }}>{subtitle}</Body>
        <View style={{ flexDirection: "row", justifyContent: "space-between", marginTop: 4 }}>
          <Text style={{ color: t.text, fontWeight: "700", fontSize: 16 }} testID="letters-progress">
            {required.length} of {state.total_words} words
          </Text>
          <Text style={{ color: t.muted, fontSize: 16 }}>{points} points</Text>
        </View>
        <View style={{ height: 8, borderRadius: 4, backgroundColor: t.line, overflow: "hidden" }}>
          <View style={{ height: 8, width: `${Math.round((100 * required.length) / state.total_words)}%`, backgroundColor: finished ? t.success : t.accent }} />
        </View>
        {group && (
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 14, marginTop: 2 }}>
            {perPlayer.map((p) => (
              <View key={p.id} style={{ flexDirection: "row", alignItems: "center", gap: 5 }}>
                <View style={{ width: 9, height: 9, borderRadius: 5, backgroundColor: colorOf(p.id) }} />
                <Text style={{ color: t.muted, fontSize: 13 }}>{p.id === me ? "You" : p.name} {p.n}</Text>
              </View>
            ))}
          </View>
        )}
        {!finished && required.length > 0 && (
          <Text style={{ color: t.muted, fontSize: 13, marginTop: 2 }}>Stuck? Tap a blank for a letter; tap again for the next.</Text>
        )}
        {state.daily && today && today.day === state.daily && (
          <View style={{ marginTop: 4 }}>
            <LetterStreak today={today} compact />
          </View>
        )}
        {finished && (
          <View style={{ marginTop: 10, padding: 14, borderRadius: 12, backgroundColor: t.card, borderColor: t.success, borderWidth: 2, gap: 4 }} testID="letters-done">
            <Text style={{ color: t.success, fontWeight: "800", fontSize: 17 }}>All {state.total_words} words found!</Text>
            <Body muted style={{ fontSize: 14 }}>
              {points} points{bonus.length ? `, with ${bonus.length} bonus word${bonus.length === 1 ? "" : "s"}` : ""}.{state.daily ? " New letters tomorrow." : ""}
            </Body>
          </View>
        )}

        {byLength.map((n) => {
          // Words A to Z with blanks where they're still missing: a hint at what's left.
          const slots = state.slots?.[n] ?? [];
          const found = slots.filter(Boolean).length;
          const finder = (w: string) => state.finds.find((f) => f.word === w)?.user_id ?? null;
          return (
            <View key={n} style={{ marginTop: 12, gap: 7 }} testID={`letters-len-${n}`}>
              <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
                <Text style={{ color: t.muted, fontSize: 12, fontWeight: "700", letterSpacing: 0.7 }}>{n} LETTERS</Text>
                <Text style={{ color: t.muted, fontSize: 12, fontWeight: "700", letterSpacing: 0.7 }}>{found} OF {state.counts[n]}</Text>
              </View>
              <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
                {slots.map((w, i) =>
                  w ? (
                    <WordChip key={w} word={w} color={colorOf(finder(w))} label={`${w}, found by ${nameOf(finder(w))}`} />
                  ) : (
                  <Pressable
                    key={`blank-${i}`}
                    onPress={() => hint(n, i)}
                    disabled={finished || (state.firsts?.[n]?.[i]?.length ?? 0) >= n - 1}
                    accessibilityRole="button"
                    accessibilityLabel={
                      state.firsts?.[n]?.[i]
                        ? `A ${n}-letter word starting with ${state.firsts[n][i]}${state.firsts[n][i]!.length < n - 1 ? ". Tap for another letter." : ""}`
                        : `A ${n}-letter word not found yet. Tap to see its first letter.`
                    }
                    testID={`letters-blank-${n}-${i}`}
                    style={{ flexDirection: "row", alignItems: "flex-end", gap: 2, height: 38, paddingHorizontal: 9, paddingBottom: 13, borderRadius: 14, borderWidth: 1.5, borderStyle: "dashed", borderColor: state.firsts?.[n]?.[i] ? t.accent : t.line }}
                  >
                    {Array.from({ length: n }, (_, j) =>
                      j < (state.firsts?.[n]?.[i]?.length ?? 0) ? (
                        <Text key={j} style={{ width: 9, marginBottom: -5, color: t.accent, fontWeight: "800", fontSize: 15, textAlign: "center" }} testID={j === 0 ? `letters-first-${n}-${i}` : undefined}>
                          {state.firsts![n][i]![j].toLowerCase()}
                        </Text>
                      ) : (
                        <View key={j} style={{ width: 7, height: 2, backgroundColor: t.line }} />
                      ),
                    )}
                  </Pressable>
                  ),
                )}
              </View>
            </View>
          );
        })}
        {bonus.length > 0 && (
          <View style={{ marginTop: 12, gap: 7 }} testID="letters-bonus">
            <Text style={{ color: t.muted, fontSize: 12, fontWeight: "700", letterSpacing: 0.7 }}>BONUS WORDS</Text>
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
              {bonus.map((f) => (
                <WordChip key={f.word} word={f.word} color={colorOf(f.user_id)} label={`Bonus word ${f.word}, found by ${nameOf(f.user_id)}`} />
              ))}
            </View>
          </View>
        )}
      </ScrollView>

      {/* A result, or the latest find by someone else. */}
      <View style={{ minHeight: 30, alignItems: "center", justifyContent: "center", paddingHorizontal: 16 }}>
        {toast ? (
          <Text key={toast.key} style={{ color: toast.good ? t.success : t.wrong, fontWeight: "700", fontSize: 15 }} testID="letters-toast" accessibilityLiveRegion="polite">
            {toast.text}
          </Text>
        ) : group && latestOther ? (
          <Text style={{ color: t.muted, fontSize: 13 }}>
            <Text style={{ color: colorOf(latestOther.user_id), fontWeight: "700" }}>{nameOf(latestOther.user_id)}</Text> found {showWord(latestOther.word).toUpperCase()}
          </Text>
        ) : null}
      </View>

      {!finished && (
        <View
          style={{ backgroundColor: t.card, borderTopWidth: 1, borderColor: t.line, borderTopLeftRadius: 18, borderTopRightRadius: 18, paddingHorizontal: 16, paddingTop: 14, paddingBottom: 16 + insets.bottom, gap: 12 }}
        >
          <View style={{ height: 46, justifyContent: "center", alignItems: "center" }}>
            <Text style={{ color: myColor, fontSize: 30, fontWeight: "800", letterSpacing: 2 }} testID="letters-word" accessibilityLabel={word ? `Your word: ${word}` : "No letters yet"}>
              {word || " "}
            </Text>
            <Pressable
              onPress={back}
              onLongPress={clear}
              disabled={!word}
              accessibilityRole="button"
              accessibilityLabel="Delete a letter (hold to clear)"
              testID="letters-delete"
              hitSlop={6}
              style={{ position: "absolute", right: 0, width: 46, height: 46, borderRadius: 23, borderWidth: 1.5, borderColor: t.line, backgroundColor: t.bg, alignItems: "center", justifyContent: "center", opacity: word ? 1 : 0.4 }}
            >
              <Ionicons name="backspace-outline" size={22} color={t.text} />
            </Pressable>
          </View>
          <View style={{ flexDirection: "row", justifyContent: "space-between", gap: 6 }}>
            {order.map((c) => {
              const used = word.includes(c);
              return (
                <Pressable
                  key={c}
                  onPress={() => add(c)}
                  disabled={used}
                  accessibilityRole="button"
                  accessibilityState={{ disabled: used }}
                  accessibilityLabel={used ? `Letter ${c}, used` : `Letter ${c}`}
                  testID={`letters-tile-${c}`}
                  // A used tile greys out until its letter is deleted.
                  style={{ flex: 1, maxWidth: 52, height: 58, borderRadius: 12, borderWidth: 1.5, alignItems: "center", justifyContent: "center", borderColor: t.line, backgroundColor: used ? t.line : t.bg, opacity: used ? 0.45 : 1 }}
                >
                  <Text style={{ fontSize: 26, fontWeight: "800", color: used ? t.muted : t.text }}>{c}</Text>
                </Pressable>
              );
            })}
          </View>
          <View style={{ flexDirection: "row", gap: 10 }}>
            <Pressable onPress={shuffle} accessibilityRole="button" testID="letters-shuffle" style={{ flex: 1, height: 48, borderRadius: 24, borderWidth: 1.5, borderColor: t.line, backgroundColor: t.card, flexDirection: "row", gap: 6, alignItems: "center", justifyContent: "center" }}>
              <Ionicons name="shuffle" size={20} color={t.text} />
              <Text style={{ color: t.text, fontWeight: "700", fontSize: 16 }}>Shuffle</Text>
            </Pressable>
            <Pressable onPress={submit} disabled={busy} accessibilityRole="button" testID="letters-enter" style={{ flex: 1, height: 48, borderRadius: 24, backgroundColor: t.accent, alignItems: "center", justifyContent: "center", opacity: busy ? 0.7 : 1 }}>
              <Text style={{ color: t.accentText, fontWeight: "700", fontSize: 16 }}>Enter</Text>
            </Pressable>
          </View>
        </View>
      )}
    </View>
  );
}

/** A found word: outlined in the color of whoever found it. */
function WordChip({ word, color, label }: { word: string; color: string; label: string }) {
  const t = useTheme();
  return (
    <View style={{ borderWidth: 2, borderColor: color, borderRadius: 14, paddingVertical: 4, paddingHorizontal: 12, backgroundColor: t.card }} accessibilityLabel={label} testID={`letters-found-${word}`}>
      <Text style={{ color: t.text, fontSize: 15, fontWeight: "600" }}>{showWord(word)}</Text>
    </View>
  );
}
