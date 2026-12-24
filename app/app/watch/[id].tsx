import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Pressable, ScrollView, Text, View, useWindowDimensions } from "react-native";
import { Stack, useLocalSearchParams } from "expo-router";
import Ionicons from "@expo/vector-icons/Ionicons";
import { supabase } from "../../lib/supabase";
import { useAuth } from "../../lib/auth";
import { PLAYER_COLORS, useDisplayColors, useTheme } from "../../lib/theme";
import { friendlyError } from "../../lib/errors";
import { analyze, formatTime } from "../../lib/puzzle";
import { gameTitle } from "../../lib/title";
import { hadBreaks, lettersBy, timeline, type ReplayEntry } from "../../lib/replay";
import type { Cell, Puzzle } from "../../lib/types";
import { Grid } from "../../components/Grid";
import { Chips, ErrorText, Loading } from "../../components/ui";

type Replay = {
  game_id: string;
  group_id: string | null;
  daily: string | null;
  replay: boolean;
  started_at: string;
  completed_at: string;
  puzzle: Puzzle;
  players: { id: string; name: string; color: string | null }[];
  entries: ReplayEntry[];
};
const SPEEDS = [1, 2, 4] as const;
const NO_SET = new Set<number>();
const noop = () => {};

/** Watch a finished puzzle fill in again, letter by letter, in each player's color. */
export default function Watch() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const t = useTheme();
  const { session } = useAuth();
  const me = session?.user.id ?? "";
  const { width, height } = useWindowDimensions();
  const [data, setData] = useState<Replay | null>(null);
  const [error, setError] = useState("");
  const [pos, setPos] = useState(0); // steps applied so far
  const [playing, setPlaying] = useState(true);
  const [speed, setSpeed] = useState<(typeof SPEEDS)[number]>(1);
  const clock = useRef(0); // playback ms at speed 1
  const posRef = useRef(0);
  posRef.current = pos;

  useEffect(() => {
    supabase.rpc("game_replay", { gm: id }).then(({ data, error }) => (error ? setError(friendlyError(error)) : setData(data as Replay)));
  }, [id]);

  const steps = useMemo(() => (data ? timeline(data.entries) : []), [data]);
  const a = useMemo(() => (data ? analyze(data.puzzle) : null), [data]);
  const chosen = useMemo(() => {
    const c: Record<string, string> = {};
    data?.players.forEach((p, i) => (c[p.id] = p.color ?? (data.group_id ? PLAYER_COLORS[i % PLAYER_COLORS.length] : t.text)));
    return c;
  }, [data, t.text]);
  const safe = useDisplayColors(chosen);
  // Solo games keep plain text color; groups can swap to color-blind-safe colors.
  const colors = data?.group_id ? safe : chosen;
  const names = useMemo(() => Object.fromEntries((data?.players ?? []).map((p) => [p.id, p.name])), [data]);

  // The playhead: advance on a timer, apply every step that's due.
  useEffect(() => {
    if (!playing || !steps.length) return;
    let lastTick = Date.now();
    const timer = setInterval(() => {
      const now = Date.now();
      clock.current += (now - lastTick) * speed;
      lastTick = now;
      let q = posRef.current;
      while (q < steps.length && steps[q].at <= clock.current) q++;
      if (q !== posRef.current) setPos(q);
      if (q >= steps.length) setPlaying(false);
    }, 40);
    return () => clearInterval(timer);
  }, [playing, speed, steps]);

  const cells = useMemo(() => {
    const out: Record<number, Cell> = {};
    for (let i = 0; i < pos; i++) {
      const s = steps[i];
      if (s.letter) out[s.idx] = { game_id: id, idx: s.idx, letter: s.letter, filled_by: s.user, revealed: s.revealed };
      else delete out[s.idx];
    }
    return out;
  }, [pos, steps, id]);
  const counts = useMemo(() => lettersBy(steps.slice(0, pos)), [steps, pos]);

  const restart = useCallback(() => {
    clock.current = 0;
    posRef.current = 0;
    setPos(0);
    setPlaying(true);
  }, []);
  const togglePlay = () => {
    if (pos >= steps.length) return restart();
    setPlaying((p) => !p);
  };
  const skipToEnd = () => {
    clock.current = steps.length ? steps[steps.length - 1].at : 0;
    setPos(steps.length);
    setPlaying(false);
  };

  if (error) return <View style={{ flex: 1, padding: 16, backgroundColor: t.bg }}><ErrorText>{error}</ErrorText></View>;
  if (!data || !a) return <Loading />;

  const cellSize = Math.max(16, Math.min(48, Math.floor(Math.min(width - 32, height - 330) / a.n)));
  const current = pos > 0 ? steps[pos - 1] : null;
  const done = pos >= steps.length;
  // The clock counts time spent solving: breaks longer than 2 minutes are left out.
  const totalSecs = steps.length ? steps[steps.length - 1].activeMs / 1000 : 0;
  const shownSecs = done ? totalSecs : current ? current.activeMs / 1000 : 0;
  const breaks = hadBreaks(steps);
  const title = `${data.replay ? "Replay · " : ""}${gameTitle(data.puzzle, data.started_at, data.daily)}`;

  return (
    <ScrollView style={{ flex: 1, backgroundColor: t.bg }} contentContainerStyle={{ padding: 16, gap: 12, alignItems: "center" }}>
      <Stack.Screen options={{ title: "Watch the solve" }} />
      <Text style={{ color: t.text, fontSize: 17, fontWeight: "700", textAlign: "center" }} testID="watch-title">
        {title}
      </Text>
      <View style={{ flexDirection: "row", gap: 16 }}>
        <Text style={{ color: t.muted, fontSize: 15, fontVariant: ["tabular-nums"] }} testID="watch-clock">
          {formatTime(shownSecs)} / {formatTime(totalSecs)}
        </Text>
        <Text style={{ color: t.muted, fontSize: 15, fontVariant: ["tabular-nums"] }} testID="watch-progress">
          {pos} / {steps.length} changes
        </Text>
      </View>
      {breaks ? (
        <Text style={{ color: t.muted, fontSize: 13 }} testID="watch-breaks">
          Breaks are skipped. The clock counts solving time only.
        </Text>
      ) : null}
      <View pointerEvents="none" accessible accessibilityLabel={`Replay of the puzzle, ${pos} of ${steps.length} changes shown`} testID="watch-grid">
        <Grid a={a} cells={cells} selected={current?.idx ?? -1} word={NO_SET} wrong={NO_SET} cursors={[]} colors={colors} names={names} cellSize={cellSize} onPress={noop} />
      </View>

      {/* Progress bar */}
      <View style={{ width: cellSize * a.n, height: 6, borderRadius: 3, backgroundColor: t.line, overflow: "hidden" }}>
        <View style={{ width: `${steps.length ? (pos / steps.length) * 100 : 100}%`, height: 6, backgroundColor: t.accent }} />
      </View>

      <View style={{ flexDirection: "row", alignItems: "center", gap: 20 }}>
        <Pressable onPress={restart} accessibilityRole="button" accessibilityLabel="Start over" hitSlop={8} testID="watch-restart">
          <Ionicons name="play-skip-back" size={28} color={t.text} />
        </Pressable>
        <Pressable
          onPress={togglePlay}
          accessibilityRole="button"
          accessibilityLabel={playing ? "Pause" : done ? "Watch again" : "Play"}
          testID="watch-play"
          style={{ width: 56, height: 56, borderRadius: 28, backgroundColor: t.accent, alignItems: "center", justifyContent: "center" }}
        >
          <Ionicons name={playing ? "pause" : done ? "refresh" : "play"} size={28} color={t.accentText} />
        </Pressable>
        <Pressable onPress={skipToEnd} accessibilityRole="button" accessibilityLabel="Skip to the end" hitSlop={8} testID="watch-end">
          <Ionicons name="play-skip-forward" size={28} color={t.text} />
        </Pressable>
      </View>
      <Chips options={SPEEDS.map((s) => ({ value: s, label: `${s}×` }))} value={speed} onChange={setSpeed} testID="watch-speed" />

      {data.players.length > 0 && (
        <View style={{ alignSelf: "stretch", gap: 6, maxWidth: 420, width: "100%" }} testID="watch-players">
          {data.players.map((p) => (
            <View key={p.id} style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
              <View style={{ width: 12, height: 12, borderRadius: 6, backgroundColor: colors[p.id] }} />
              <Text style={{ color: t.text, flex: 1 }} numberOfLines={1}>
                {p.name}
                {p.id === me ? " (you)" : ""}
              </Text>
              <Text style={{ color: t.muted, fontVariant: ["tabular-nums"] }} testID={`watch-count-${p.id}`}>
                {counts[p.id] ?? 0} letters
              </Text>
            </View>
          ))}
        </View>
      )}
    </ScrollView>
  );
}
