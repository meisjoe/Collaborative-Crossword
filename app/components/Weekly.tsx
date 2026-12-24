import { useCallback, useState } from "react";
import { Text, View } from "react-native";
import { useFocusEffect, useRouter } from "expo-router";
import Ionicons from "@expo/vector-icons/Ionicons";
import { supabase } from "../lib/supabase";
import { useTheme } from "../lib/theme";
import { friendlyError } from "../lib/errors";
import { formatTime } from "../lib/puzzle";
import { Body, Button, Card, ErrorText } from "./ui";

type WeeklyGame = { game_id: string; group_id: string | null; group_name: string | null; completed_at: string | null; secs: number | null };
type PastWeek = { week: string; puzzle_id: string; title: string; theme: string | null; game_id: string | null; completed_at: string | null };
export type MyWeekly = {
  week: string;
  puzzle_id: string | null;
  title: string | null;
  theme: string | null;
  level: string | null;
  finished: number;
  games: WeeklyGame[];
  past: PastWeek[];
};

const LEVEL: Record<string, string> = { easy: "Easy", medium: "Medium", hard: "Hard", expert: "Expert" };

/** "Sun, Jan 3" for a YYYY-MM-DD date. */
export function sundayLabel(day: string) {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });
}

export function useMyWeekly() {
  const [weekly, setWeekly] = useState<MyWeekly | null>(null);
  const [error, setError] = useState("");
  const reload = useCallback(() => {
    supabase.rpc("my_weekly").then(({ data, error }) => {
      if (error) return setError(friendlyError(error));
      setWeekly(data as MyWeekly);
    });
  }, []);
  useFocusEffect(reload);
  return { weekly, error };
}

/** Start (or continue) a week's Sunday puzzle, solo or in a group, and open it. */
export function useStartWeekly() {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState("");
  async function start(week: string | null, groupId: string | null, existing?: string | null) {
    if (existing) return router.push(`/game/${existing}`);
    setBusy(groupId ?? week ?? "solo");
    setError("");
    const { data, error } = await supabase.rpc("start_weekly", { wk: week, g: groupId });
    setBusy(null);
    if (error) return setError(friendlyError(error));
    router.push(`/game/${data.id}`);
  }
  return { start, busy, error };
}

/** This week's themed Sunday puzzle, on the Play tab. Hidden in weeks without one. */
export function WeeklyCard() {
  const t = useTheme();
  const router = useRouter();
  const { weekly } = useMyWeekly();
  const { start, busy, error } = useStartWeekly();
  const [groups, setGroups] = useState<{ id: string; name: string }[] | null>(null);
  if (!weekly?.puzzle_id) return null;

  const solo = weekly.games.find((g) => !g.group_id);
  const groupGames = weekly.games.filter((g) => g.group_id);
  async function pickGroup() {
    const { data } = await supabase.from("groups").select("id, name").order("name");
    setGroups(data ?? []);
  }

  return (
    <Card style={{ borderColor: t.gold, borderWidth: 2 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
        <View style={{ width: 44, height: 44, borderRadius: 22, backgroundColor: t.selectedWord, alignItems: "center", justifyContent: "center" }}>
          <Ionicons name={solo?.completed_at ? "checkmark-circle" : "star"} size={26} color={solo?.completed_at ? t.success : t.gold} />
        </View>
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={{ color: t.muted, fontSize: 12, fontWeight: "700", letterSpacing: 1 }}>SUNDAY PUZZLE · {sundayLabel(weekly.week).toUpperCase()}</Text>
          <Text style={{ color: t.text, fontSize: 18, fontWeight: "800" }} testID="weekly-title">
            {weekly.title}
          </Text>
          <Text style={{ color: t.muted, fontSize: 14 }} testID="weekly-status">
            {solo?.completed_at
              ? `Solved in ${formatTime(solo.secs ?? 0)}`
              : `Themed ${LEVEL[weekly.level ?? "medium"] ?? "Medium"} 15×15 · free all week, solo or with a group${weekly.finished ? ` · ${weekly.finished} finished` : ""}`}
          </Text>
        </View>
      </View>
      <View style={{ flexDirection: "row", gap: 8, flexWrap: "wrap" }}>
        {solo?.completed_at ? (
          <Button kind="secondary" title="See your puzzle" onPress={() => router.push(`/game/${solo.game_id}?review=1`)} testID="weekly-review" />
        ) : (
          <Button title={solo ? "Continue" : "Play solo"} busy={busy === weekly.week} onPress={() => start(weekly.week, null, solo?.game_id)} testID="weekly-play" />
        )}
        <Button kind="secondary" title="Play with a group" onPress={pickGroup} testID="weekly-group" />
      </View>
      {groupGames.map((g) => (
        <Button
          key={g.game_id}
          small
          kind="secondary"
          title={`With ${g.group_name}: ${g.completed_at ? `solved in ${formatTime(g.secs ?? 0)}` : "continue"}`}
          onPress={() => router.push(`/game/${g.game_id}${g.completed_at ? "?review=1" : ""}`)}
          testID={`weekly-groupgame-${g.group_id}`}
        />
      ))}
      {groups && (
        <View style={{ gap: 6 }} testID="weekly-groups">
          {groups.length === 0 && <Body muted>You're not in any groups yet. Make one on the Groups tab.</Body>}
          {groups.map((gr) => (
            <Button
              key={gr.id}
              small
              kind="secondary"
              title={gr.name}
              busy={busy === gr.id}
              onPress={() => start(weekly.week, gr.id, groupGames.find((g) => g.group_id === gr.id)?.game_id)}
              testID={`weekly-pick-${gr.id}`}
            />
          ))}
        </View>
      )}
      {weekly.past.length > 0 && <Button small kind="secondary" title="Past Sunday puzzles" onPress={() => router.push("/weekly")} testID="weekly-past" />}
      <ErrorText>{error}</ErrorText>
    </Card>
  );
}

/** Earlier Sundays' puzzles, still playable. */
export function PastWeeks() {
  const t = useTheme();
  const { weekly, error } = useMyWeekly();
  const { start, busy, error: startError } = useStartWeekly();
  return (
    <View style={{ gap: 10 }}>
      <ErrorText>{error || startError}</ErrorText>
      {weekly?.past.length === 0 && <Body muted>No earlier Sunday puzzles yet.</Body>}
      {weekly?.past.map((p) => (
        <View key={p.week} style={{ flexDirection: "row", alignItems: "center", gap: 10 }} testID={`past-${p.week}`}>
          <View style={{ flex: 1 }}>
            <Text style={{ color: t.text, fontWeight: "700" }}>{p.title}</Text>
            <Text style={{ color: t.muted, fontSize: 13 }}>
              {sundayLabel(p.week)}
              {p.completed_at ? " · solved" : p.game_id ? " · in progress" : ""}
            </Text>
          </View>
          <Button
            small
            kind={p.completed_at ? "secondary" : "primary"}
            title={p.completed_at ? "See it" : p.game_id ? "Continue" : "Play"}
            busy={busy === p.week}
            onPress={() => start(p.week, null, p.game_id)}
            testID={`past-play-${p.week}`}
          />
        </View>
      ))}
    </View>
  );
}
