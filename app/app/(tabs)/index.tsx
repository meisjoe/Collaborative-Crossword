import { useCallback, useState } from "react";
import { Pressable, View } from "react-native";
import { useFocusEffect, useRouter } from "expo-router";
import { supabase } from "../../lib/supabase";
import { useTheme } from "../../lib/theme";
import { DEFAULT_SIZE, DIFFICULTIES, SIZES, describeAllowance, timeAgo, useAllowance, useStartGame } from "../../lib/play";
import type { Difficulty } from "../../lib/types";
import { Body, Button, Card, Chips, ErrorText, Heading, Screen } from "../../components/ui";

type GameRow = {
  id: string;
  started_at: string;
  completed_at: string | null;
  group_id: string | null;
  puzzles: { title: string; size: number; difficulty: string } | null;
  groups: { name: string } | null;
};

export default function Play() {
  const t = useTheme();
  const router = useRouter();
  const { allowance } = useAllowance();
  const { start, busy, error } = useStartGame();
  const [size, setSize] = useState(DEFAULT_SIZE);
  const [difficulty, setDifficulty] = useState<Difficulty>("easy");
  const [games, setGames] = useState<GameRow[]>([]);

  useFocusEffect(
    useCallback(() => {
      supabase
        .from("games")
        .select("id, started_at, completed_at, group_id, puzzles(title, size, difficulty), groups(name)")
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
        <Chips options={DIFFICULTIES} value={difficulty} onChange={setDifficulty} />
        <Button title="Solo puzzle" onPress={() => start({ size, difficulty })} busy={busy} testID="start-solo" />
        <Body muted>To solve with friends, open a group and start a puzzle there.</Body>
        <ErrorText>{error}</ErrorText>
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
            {g.groups ? `With ${g.groups.name}` : "Solo"} · {g.puzzles?.size}×{g.puzzles?.size} {g.puzzles?.difficulty} · {timeAgo(g.started_at)}
          </Body>
        </View>
        <Body style={{ color: g.completed_at ? t.success : t.accent, fontWeight: "600" }}>{g.completed_at ? "Solved" : "Continue"}</Body>
      </Card>
    </Pressable>
  );
}
