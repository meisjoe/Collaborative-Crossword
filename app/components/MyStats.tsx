import { useCallback, useState } from "react";
import { Text, View } from "react-native";
import { useFocusEffect } from "expo-router";
import Ionicons from "@expo/vector-icons/Ionicons";
import { supabase } from "../lib/supabase";
import { useTheme } from "../lib/theme";
import { formatTime } from "../lib/puzzle";
import { Body, Card, Heading } from "./ui";

export type Stats = {
  solved: number;
  solo: number;
  with_groups: number;
  by_level: Record<string, number>;
  fastest_solo: Record<string, number>;
  words: number;
  points: number;
  best_week: number;
  current_streak: number;
  longest_streak: number;
  played_today: boolean;
  days_played: number;
};

const LEVELS = ["easy", "medium", "hard", "expert"] as const;
const LEVEL_NAME: Record<string, string> = { easy: "Easy", medium: "Medium", hard: "Hard", expert: "Expert" };
const n = (x: number) => x.toLocaleString();

/** Your streak and totals, at the top of the Me tab. Needs a connection. */
export function MyStats() {
  const t = useTheme();
  const [s, setS] = useState<Stats | null>(null);
  useFocusEffect(
    useCallback(() => {
      supabase.rpc("my_stats").then(({ data }) => data && setS(data as Stats));
    }, []),
  );
  if (!s) return null;

  const Tile = ({ label, value, testID }: { label: string; value: string; testID?: string }) => (
    <View style={{ flexGrow: 1, flexBasis: "30%", minWidth: 90, padding: 10, borderRadius: 10, backgroundColor: t.bg, borderWidth: 1, borderColor: t.line, gap: 2 }}>
      <Text style={{ color: t.text, fontSize: 20, fontWeight: "800" }} testID={testID}>
        {value}
      </Text>
      <Text style={{ color: t.muted, fontSize: 12 }}>{label}</Text>
    </View>
  );

  const streakLine =
    s.current_streak === 0
      ? s.solved
        ? "Finish a puzzle today to start a streak."
        : "Finish your first puzzle to start a streak."
      : s.played_today
        ? "You've played today. See you tomorrow!"
        : "Finish a puzzle today to keep it going.";
  const fastest = LEVELS.filter((l) => s.fastest_solo[l] != null);

  return (
    <Card>
      <Heading>Your stats</Heading>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }} testID="streak">
        <Ionicons name={s.current_streak ? "flame" : "flame-outline"} size={40} color={s.current_streak ? "#ea580c" : t.muted} />
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={{ color: t.text, fontSize: 18, fontWeight: "800" }} testID="streak-days">
            {s.current_streak} day streak
          </Text>
          <Text style={{ color: t.muted, fontSize: 13 }}>
            {streakLine}
            {s.longest_streak > s.current_streak ? ` Best: ${s.longest_streak} days.` : ""}
          </Text>
        </View>
      </View>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
        <Tile label="Puzzles finished" value={n(s.solved)} testID="stat-solved" />
        <Tile label="Words solved" value={n(s.words)} testID="stat-words" />
        <Tile label="Points" value={n(s.points)} testID="stat-points" />
        <Tile label="Best week" value={n(s.best_week)} />
        <Tile label="Days played" value={n(s.days_played)} />
        <Tile label="Longest streak" value={`${s.longest_streak}`} testID="stat-longest" />
      </View>
      {s.solved > 0 && (
        <Body muted style={{ fontSize: 13 }} testID="stat-levels">
          {LEVELS.filter((l) => s.by_level[l]).map((l) => `${LEVEL_NAME[l]} ${s.by_level[l]}`).join(" · ")} · {s.solo} solo, {s.with_groups} with groups
        </Body>
      )}
      {fastest.length > 0 && (
        <Body muted style={{ fontSize: 13 }} testID="stat-fastest">
          Fastest solo: {fastest.map((l) => `${LEVEL_NAME[l]} ${formatTime(s.fastest_solo[l])}`).join(" · ")}
        </Body>
      )}
    </Card>
  );
}
