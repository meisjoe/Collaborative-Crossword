import { useCallback, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { useFocusEffect, useRouter } from "expo-router";
import Ionicons from "@expo/vector-icons/Ionicons";
import { supabase } from "../lib/supabase";
import { useTheme } from "../lib/theme";
import { friendlyError } from "../lib/errors";
import { formatTime } from "../lib/puzzle";
import { dailyTitle } from "../lib/title";
import { Body, Button, Card, ErrorText } from "./ui";

export type MyDaily = {
  day: string;
  puzzle_id: string;
  level: string;
  /** Set on themed dailies (holidays). */
  theme?: string | null;
  game_id: string | null;
  started_at: string | null;
  completed_at: string | null;
  secs: number | null;
  rank: number | null;
  finished: number;
};

const LEVEL: Record<string, string> = { easy: "Easy", medium: "Medium", hard: "Hard", expert: "Expert" };

export function useMyDaily() {
  const [daily, setDaily] = useState<MyDaily | null>(null);
  const [error, setError] = useState("");
  useFocusEffect(
    useCallback(() => {
      supabase.rpc("my_daily").then(({ data, error }) => {
        if (error) return setError(friendlyError(error));
        setDaily(data as MyDaily);
      });
    }, []),
  );
  return { daily, error };
}

/** Today's daily puzzle, at the top of the Play tab. */
export function DailyCard() {
  const t = useTheme();
  const router = useRouter();
  const { daily, error } = useMyDaily();
  const [busy, setBusy] = useState(false);
  const [startError, setStartError] = useState("");
  if (error && !daily) return null;
  if (!daily) return null;

  async function play() {
    if (daily?.game_id) return router.push(`/game/${daily.game_id}`);
    setBusy(true);
    setStartError("");
    const { data, error } = await supabase.rpc("start_daily");
    setBusy(false);
    if (error) return setStartError(friendlyError(error));
    router.push(`/game/${data.id}`);
  }

  const done = !!daily.completed_at;
  return (
    <Card style={{ borderColor: t.accent, borderWidth: 2 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
        <View style={{ width: 44, height: 44, borderRadius: 22, backgroundColor: t.selectedWord, alignItems: "center", justifyContent: "center" }}>
          <Ionicons name={done ? "checkmark-circle" : "calendar"} size={26} color={done ? t.success : t.accent} />
        </View>
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={{ color: t.text, fontSize: 18, fontWeight: "800" }}>{dailyTitle(daily.day)}</Text>
          <Text style={{ color: t.muted, fontSize: 14 }} testID="daily-status">
            {done
              ? `Solved in ${formatTime(daily.secs ?? 0)}${daily.rank ? ` · #${daily.rank} of ${daily.finished}` : ""}`
              : `${daily.theme ? `Theme: ${daily.theme} · ` : ""}${LEVEL[daily.level] ?? "Medium"} 15×15 · the same puzzle for everyone today · free${daily.finished ? ` · ${daily.finished} finished` : ""}`}
          </Text>
        </View>
      </View>
      <View style={{ flexDirection: "row", gap: 8, flexWrap: "wrap" }}>
        {!done && <Button title={daily.game_id ? "Continue" : "Play today's puzzle"} busy={busy} onPress={play} testID="daily-play" />}
        <Button kind={done ? "primary" : "secondary"} title="Leaderboard" onPress={() => router.push("/daily")} testID="daily-leaderboard" />
        {done && <Button kind="secondary" title="See your puzzle" onPress={() => router.push(`/game/${daily.game_id}?review=1`)} testID="daily-review" />}
      </View>
      <ErrorText>{startError}</ErrorText>
    </Card>
  );
}

type Row = { rank: number; user_id: string; display_name: string; secs: number; revealed: boolean; is_me: boolean; is_friend: boolean };

/** A day's daily leaderboard (today unless given). */
export function DailyBoard({ day }: { day?: string }) {
  const t = useTheme();
  const [friends, setFriends] = useState(false);
  const [rows, setRows] = useState<Row[] | null>(null);
  const [error, setError] = useState("");
  useFocusEffect(
    useCallback(() => {
      setRows(null);
      supabase.rpc("daily_leaderboard", { d: day ?? null, friends_only: friends }).then(({ data, error }) => {
        if (error) return setError(friendlyError(error));
        setRows(data as Row[]);
      });
    }, [day, friends]),
  );

  return (
    <View style={{ gap: 8 }}>
      <View style={{ flexDirection: "row", gap: 8 }}>
        {[
          { v: false, label: "Everyone" },
          { v: true, label: "Friends" },
        ].map((o) => (
          <Pressable
            key={o.label}
            onPress={() => setFriends(o.v)}
            accessibilityRole="tab"
            accessibilityState={{ selected: friends === o.v }}
            testID={`daily-board-${o.v ? "friends" : "everyone"}`}
            style={{ paddingVertical: 6, paddingHorizontal: 14, borderRadius: 999, borderWidth: 1, borderColor: friends === o.v ? t.accent : t.line, backgroundColor: friends === o.v ? t.accent : t.card }}
          >
            <Text style={{ color: friends === o.v ? t.accentText : t.text, fontWeight: "600" }}>{o.label}</Text>
          </Pressable>
        ))}
      </View>
      <ErrorText>{error}</ErrorText>
      {rows?.length === 0 && <Body muted>Nobody has finished it yet{friends ? " among your friends" : ""}. Be the first!</Body>}
      {rows?.map((r) => (
        <View
          key={r.user_id}
          testID={`daily-row-${r.user_id}`}
          style={{ flexDirection: "row", alignItems: "center", gap: 10, paddingVertical: 8, paddingHorizontal: 10, borderRadius: 8, backgroundColor: r.is_me ? t.selectedWord : "transparent" }}
        >
          <Text style={{ color: t.muted, width: 34, fontWeight: "700", textAlign: "right" }}>#{r.rank}</Text>
          <Text style={{ color: t.text, flex: 1, fontWeight: r.is_me ? "800" : "500" }} numberOfLines={1}>
            {r.display_name}
            {r.is_me ? " (you)" : ""}
          </Text>
          {r.revealed && <Text style={{ color: t.muted, fontSize: 12 }}>revealed some</Text>}
          <Text style={{ color: t.text, fontWeight: "700", fontVariant: ["tabular-nums"] }}>{formatTime(r.secs)}</Text>
        </View>
      ))}
    </View>
  );
}
