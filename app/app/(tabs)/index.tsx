import { useCallback, useState } from "react";
import { Pressable, View } from "react-native";
import { useFocusEffect, useRouter } from "expo-router";
import { supabase } from "../../lib/supabase";
import { useTheme } from "../../lib/theme";
import { DEFAULT_SIZE, SIZES, describeAllowance, timeAgo, useAllowance } from "../../lib/play";
import { PuzzlePicker } from "../../components/PuzzlePicker";
import type { Difficulty } from "../../lib/types";
import { Body, Button, Card, Chips, ErrorText, Heading, Screen } from "../../components/ui";

type GameRow = {
  id: string;
  started_at: string;
  completed_at: string | null;
  group_id: string | null;
  puzzles: { title: string; size: number; difficulty: string; difficulty_score: number | null } | null;
  groups: { name: string } | null;
};

export default function Play() {
  const t = useTheme();
  const router = useRouter();
  const { allowance } = useAllowance();
  const [size, setSize] = useState(DEFAULT_SIZE);
  const [games, setGames] = useState<GameRow[]>([]);

  useFocusEffect(
    useCallback(() => {
      supabase
        .from("games")
        .select("id, started_at, completed_at, group_id, puzzles(title, size, difficulty, difficulty_score), groups(name)")
        .order("started_at", { ascending: false })
        .limit(20)
        .then(({ data }) => setGames((data as any) ?? []));
    }, []),
  );

  const inProgress = games.filter((g) => !g.completed_at);
  const done = games.filter((g) => g.completed_at);

  return (
    <Screen>
      <Card>
        <Heading>New puzzle</Heading>
        <Chips options={SIZES} value={size} onChange={setSize} />
        <PuzzlePicker size={size} />
        <Body muted>Solo puzzles. To solve with friends, open a group and pick a puzzle there.</Body>
        <Body muted style={{ fontSize: 14 }}>{describeAllowance(allowance)}</Body>
      </Card>

      {inProgress.length > 0 && <Heading>In progress</Heading>}
      {inProgress.map((g) => (
        <GameItem key={g.id} g={g} onPress={() => router.push(`/game/${g.id}`)} />
      ))}
      {done.length > 0 && <Heading>Solved</Heading>}
      {done.map((g) => (
        <GameItem key={g.id} g={g} onPress={() => router.push(`/game/${g.id}`)} />
      ))}
      {games.length === 0 && <Body muted>No puzzles yet. Start one above!</Body>}
      <View style={{ height: 8, backgroundColor: t.bg }} />
    </Screen>
  );
}

function GameItem({ g, onPress }: { g: GameRow; onPress: () => void }) {
  const t = useTheme();
  return (
    <Pressable onPress={onPress} accessibilityRole="button">
      <Card style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
        <View style={{ flex: 1, gap: 2 }}>
          <Body style={{ fontWeight: "600" }}>{g.puzzles?.title ?? "Puzzle"}</Body>
          <Body muted style={{ fontSize: 14 }}>
            {g.groups ? `With ${g.groups.name}` : "Solo"} · {g.puzzles?.size}×{g.puzzles?.size}{g.puzzles?.difficulty_score ? ` · difficulty ${g.puzzles.difficulty_score}/10` : ""} · {timeAgo(g.started_at)}
          </Body>
        </View>
        <Body style={{ color: g.completed_at ? t.success : t.accent, fontWeight: "600" }}>{g.completed_at ? "Solved" : "Continue"}</Body>
      </Card>
    </Pressable>
  );
}
