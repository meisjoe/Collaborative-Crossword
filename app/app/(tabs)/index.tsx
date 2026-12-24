import { useCallback, useState } from "react";
import { Pressable, View } from "react-native";
import { useFocusEffect, useRouter } from "expo-router";
import { supabase } from "../../lib/supabase";
import { useTheme } from "../../lib/theme";
import { PUZZLE_SIZE, describeAllowance, useAllowance } from "../../lib/play";
import { PuzzlePicker } from "../../components/PuzzlePicker";
import { OfflinePuzzles, OfflineStatus } from "../../components/OfflinePuzzles";
import { useOffline } from "../../lib/offline";
import type { Difficulty } from "../../lib/types";
import { Body, Button, Card, ErrorText, Heading, Screen } from "../../components/ui";
import { gameTitle } from "../../lib/title";
import { DailyCard } from "../../components/Daily";
import { WeeklyCard } from "../../components/Weekly";

type GameRow = {
  id: string;
  started_at: string;
  completed_at: string | null;
  group_id: string | null;
  daily: string | null;
  weekly: string | null;
  race_id: string | null;
  puzzles: { title: string; size: number; difficulty: string; difficulty_score: number | null; weekly_on?: string | null } | null;
  groups: { name: string } | null;
};

export default function Play() {
  const t = useTheme();
  const router = useRouter();
  const { allowance } = useAllowance();
  const [games, setGames] = useState<GameRow[]>([]);
  const { online, syncedAt } = useOffline();

  useFocusEffect(
    useCallback(() => {
      supabase
        .from("games")
        .select("id, started_at, completed_at, group_id, daily, weekly, race_id, puzzles(title, size, difficulty, difficulty_score, weekly_on), groups(name)")
        .order("started_at", { ascending: false })
        .limit(20)
        .then(({ data }) => data && setGames(data as any));
    }, [syncedAt]),
  );

  const inProgress = games.filter((g) => !g.completed_at);
  const done = games.filter((g) => g.completed_at);

  if (!online) {
    return (
      <Screen>
        <OfflinePuzzles />
      </Screen>
    );
  }

  return (
    <Screen>
      <OfflineStatus />
      <DailyCard />
      <WeeklyCard />
      <Card>
        <Heading>New puzzle</Heading>
        <PuzzlePicker size={PUZZLE_SIZE} />
        <Body muted>Solo puzzles. To solve with friends, open a group and pick a puzzle there.</Body>
        <Body muted style={{ fontSize: 14 }}>{describeAllowance(allowance)}</Body>
      </Card>

      {inProgress.length > 0 && <Heading>In progress</Heading>}
      {inProgress.map((g) => (
        <GameItem key={g.id} g={g} onPress={() => router.push(`/game/${g.id}`)} />
      ))}
      {done.length > 0 && <Heading>Solved</Heading>}
      {done.map((g) => (
        // review: show this finished puzzle and its scores, not the group's newer one.
        <GameItem key={g.id} g={g} onPress={() => router.push(`/game/${g.id}?review=1`)} />
      ))}
      {games.length === 0 && <Body muted>No puzzles yet. Start one above!</Body>}
      <View style={{ height: 8, backgroundColor: t.bg }} />
    </Screen>
  );
}

function GameItem({ g, onPress }: { g: GameRow; onPress: () => void }) {
  const t = useTheme();
  return (
    <Pressable onPress={onPress} accessibilityRole="button" testID={`play-game-${g.id}`}>
      <Card style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
        <View style={{ flex: 1, gap: 2 }}>
          <Body style={{ fontWeight: "600" }}>{gameTitle(g.puzzles, g.started_at, g.daily)}</Body>
          <Body muted style={{ fontSize: 14 }}>
            {g.groups ? `With ${g.groups.name}` : g.race_id ? "Race" : g.daily ? "Daily puzzle" : g.weekly ? "Sunday puzzle" : "Solo"}{g.puzzles?.difficulty_score ? ` · difficulty ${g.puzzles.difficulty_score}/10` : ""}
          </Body>
        </View>
        <Body style={{ color: g.completed_at ? t.success : t.accent, fontWeight: "600" }}>{g.completed_at ? "Solved" : "Continue"}</Body>
      </Card>
    </Pressable>
  );
}
