import { useCallback, useEffect, useState } from "react";
import { Pressable, ScrollView, View } from "react-native";
import { Stack, useFocusEffect, useLocalSearchParams, useRouter } from "expo-router";
import { supabase } from "../../../lib/supabase";
import { useAuth } from "../../../lib/auth";
import { useTheme } from "../../../lib/theme";
import { friendlyError } from "../../../lib/errors";
import { confirm } from "../../../lib/confirm";
import { shareLink, shareableLink } from "../../../lib/links";
import { useGroup } from "../../../lib/group";
import { useFriends } from "../../../lib/friends";
import { PUZZLE_SIZE, describeAllowance, useAllowance } from "../../../lib/play";
import { PuzzlePicker } from "../../../components/PuzzlePicker";
import type { Difficulty } from "../../../lib/types";
import { Chat } from "../../../components/Chat";
import { ColorPicker } from "../../../components/ColorPicker";
import { Body, Button, Card, Chips, ErrorText, Field, Heading, Loading, Screen } from "../../../components/ui";
import { SettingsCog } from "../../../components/SettingsCog";
import { gameTitle } from "../../../lib/title";
import { useUnread } from "../../../lib/unread";
import { useShell } from "../../../lib/shell";
import Ionicons from "@expo/vector-icons/Ionicons";
import { Scoreboard, type Score } from "../../../components/Completion";

type GameRow = { id: string; started_at: string; completed_at: string | null; started_by: string; puzzles: { title: string; size: number; difficulty: string; difficulty_score: number | null } | null };

export default function GroupScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { session } = useAuth();
  const me = session?.user.id;
  const router = useRouter();
  const { width, shell } = useShell();
  const wide = width >= 900;
  const data = useGroup(id);
  const unread = useUnread();
  const t = useTheme();
  const [tab, setTab] = useState<"puzzles" | "chat">("puzzles");

  useEffect(() => {
    if (data.missing) router.replace("/groups");
  }, [data.missing, router]);

  if (!data.group) return <Loading />;
  const puzzles = <PuzzlesPanel groupId={id} names={data.names} colors={data.colors} me={me ?? ""} />;
  const unreadChat = unread.counts[id] ?? 0;
  const chat = <Chat groupId={id} names={data.names} colors={data.colors} />;

  return (
    <>
      <Stack.Screen
        options={{
          title: data.group.name,
          // With the desktop sidebar, the cog is on the group's row there instead.
          headerRight: () => (shell ? null : <SettingsCog groupId={id} color={t.text} />),
        }}
      />
      {wide ? (
        <View style={{ flex: 1, flexDirection: "row" }}>
          <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: 16, gap: 16 }}>
            {puzzles}
          </ScrollView>
          <View style={{ width: 380, borderLeftWidth: 1, borderColor: "#8883" }}>{chat}</View>
        </View>
      ) : (
        <View style={{ flex: 1 }}>
          <View style={{ paddingHorizontal: 16, paddingTop: 8 }}>
            <Chips
              options={[
                { value: "puzzles", label: "Puzzles" },
                { value: "chat", label: unreadChat ? `Chat (${unreadChat})` : "Chat" },
              ]}
              value={tab}
              onChange={setTab}
            />
          </View>
          {tab === "chat" ? chat : <Screen>{puzzles}</Screen>}
        </View>
      )}
    </>
  );
}

function PuzzlesPanel({ groupId, names, colors, me }: { groupId: string; names: Record<string, string>; colors: Record<string, string>; me: string }) {
  const t = useTheme();
  const router = useRouter();
  const { allowance } = useAllowance();
  const [games, setGames] = useState<GameRow[]>([]);
  // A solved puzzle tapped open: its final scores, shown right in the list.
  const [shown, setShown] = useState<string | null>(null);
  const [scores, setScores] = useState<Record<string, Score[]>>({});
  const toggle = (gameId: string) => {
    if (shown === gameId) return setShown(null);
    setShown(gameId);
    if (!scores[gameId])
      supabase.rpc("game_scoreboard", { gm: gameId }).then(({ data }) => setScores((s) => ({ ...s, [gameId]: (data as Score[]) ?? [] })));
  };

  useFocusEffect(
    useCallback(() => {
      const load = () =>
        supabase
          .from("games")
          .select("id, started_at, completed_at, started_by, puzzles(title, size, difficulty, difficulty_score)")
          .eq("group_id", groupId)
          .order("started_at", { ascending: false })
          .limit(30)
          .then(({ data }) => setGames((data as any) ?? []));
      load();
      const ch = supabase
        .channel(`group-games-${groupId}-${Math.random().toString(36).slice(2)}`)
        .on("postgres_changes", { event: "*", schema: "public", table: "games", filter: `group_id=eq.${groupId}` }, load)
        .subscribe();
      return () => {
        supabase.removeChannel(ch);
      };
    }, [groupId]),
  );

  return (
    <View style={{ gap: 12 }}>
      <Card>
        <Heading>Start a group puzzle</Heading>
        <PuzzlePicker groupId={groupId} size={PUZZLE_SIZE} />
        <Body muted style={{ fontSize: 14 }}>
          Starting uses one of your puzzles; everyone else joins free. {describeAllowance(allowance)}
        </Body>
      </Card>
      <Heading>Group puzzles</Heading>
      {games.length === 0 && <Body muted>No puzzles yet.</Body>}
      {games.map((g) => (
        <Card key={g.id} style={{ gap: 10 }}>
          <Pressable
            // In progress: join in. Solved: show its final scores here (the puzzle itself is a tap further).
            onPress={() => (g.completed_at ? toggle(g.id) : router.push(`/game/${g.id}`))}
            accessibilityRole="button"
            accessibilityState={g.completed_at ? { expanded: shown === g.id } : undefined}
            testID={`group-game-${g.id}`}
            style={{ flexDirection: "row", alignItems: "center" }}
          >
            <View style={{ flex: 1 }}>
              <Body style={{ fontWeight: "600" }}>{gameTitle(g.puzzles, g.started_at)}</Body>
              <Body muted style={{ fontSize: 14 }}>
                Started by {names[g.started_by] ?? "a former member"}
                {g.puzzles?.difficulty_score ? ` · difficulty ${g.puzzles.difficulty_score}/10` : ""}
              </Body>
            </View>
            <Body style={{ color: g.completed_at ? t.success : t.accent, fontWeight: "600" }}>{g.completed_at ? "Solved" : "Join in"}</Body>
            {g.completed_at && <Ionicons name={shown === g.id ? "chevron-up" : "chevron-down"} size={18} color={t.muted} style={{ marginLeft: 6 }} />}
          </Pressable>
          {shown === g.id && (
            <View style={{ gap: 8 }} testID={`group-game-scores-${g.id}`}>
              {!scores[g.id] ? (
                <Body muted style={{ fontSize: 14 }}>Loading scores…</Body>
              ) : scores[g.id].length === 0 ? (
                <Body muted style={{ fontSize: 14 }}>No points scored on this one.</Body>
              ) : (
                <Scoreboard rows={scores[g.id]} me={me} colors={colors} title="FINAL SCORES" />
              )}
              <Button small kind="secondary" title="Open puzzle" onPress={() => router.push(`/game/${g.id}?review=1`)} testID={`open-game-${g.id}`} />
            </View>
          )}
        </Card>
      ))}
    </View>
  );
}
