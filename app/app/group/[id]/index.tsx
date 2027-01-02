import { useCallback, useEffect, useState } from "react";
import { Modal, Platform, Pressable, ScrollView, View } from "react-native";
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
import { Scoreboard, type Score } from "../../../components/Completion";
import { RaceCard } from "../../../components/Race";
import { ActivePuzzle, type Progress } from "../../../components/ActivePuzzle";
import { LetterExtraCard, LetterGameItem, LetterTodayCard, useLetterGames, useLetterToday } from "../../../components/LetterSet";
import { LETTER_GAME } from "../../../lib/letters";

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
  const [active, setActive] = useState<Progress | null>(null);
  const [kind, setKind] = useState<"crossword" | "letters">("crossword");
  const letterGames = useLetterGames(groupId);
  const letterToday = useLetterToday();
  const groupToday = letterGames.find((g) => g.daily && g.daily === letterToday?.day) ?? null;
  // A solved puzzle tapped: its final scores, in a popup.
  const [shown, setShown] = useState<string | null>(null);
  const [scores, setScores] = useState<Record<string, Score[]>>({});
  const shownGame = games.find((g) => g.id === shown);
  const toggle = (gameId: string) => {
    if (shown === gameId) return setShown(null);
    setShown(gameId);
    if (!scores[gameId])
      supabase.rpc("game_scoreboard", { gm: gameId }).then(({ data }) => setScores((s) => ({ ...s, [gameId]: (data as Score[]) ?? [] })));
  };

  useFocusEffect(
    useCallback(() => {
      const load = () => {
        supabase
          .from("games")
          .select("id, started_at, completed_at, started_by, puzzles(title, size, difficulty, difficulty_score)")
          .eq("group_id", groupId)
          .order("started_at", { ascending: false })
          .limit(30)
          .then(({ data }) => setGames((data as any) ?? []));
        // The group's puzzle in progress, with how full it is.
        supabase.rpc("my_group_progress").then(({ data }) => setActive(((data as Progress[]) ?? []).find((r) => r.group_id === groupId) ?? null));
      };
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

  const activeGame = active && games.find((g) => g.id === active.game_id);
  const others = games.filter((g) => g.id !== active?.game_id);

  return (
    <View style={{ gap: 12 }}>
      {active && (
        <Pressable onPress={() => router.push(`/game/${active.game_id}`)} accessibilityRole="button" accessibilityLabel={`Continue the puzzle in progress, ${Math.round((100 * active.filled) / (active.squares || 1))}% filled`} testID="active-puzzle">
          <Card style={{ borderColor: t.accent, borderWidth: 2, gap: 6 }}>
            <Heading>Puzzle in progress</Heading>
            {activeGame && (
              <Body muted style={{ fontSize: 14 }}>
                Started by {names[activeGame.started_by] ?? "a former member"}
              </Body>
            )}
            <ActivePuzzle p={active} />
            <View style={{ alignSelf: "flex-start", marginTop: 6, backgroundColor: t.accent, borderRadius: 20, paddingVertical: 8, paddingHorizontal: 18 }}>
              <Body style={{ color: t.accentText, fontWeight: "700" }}>Continue</Body>
            </View>
          </Card>
        </Pressable>
      )}
      <Chips
        options={[{ value: "crossword", label: "Crossword" }, { value: "letters", label: LETTER_GAME }]}
        value={kind}
        onChange={setKind}
        testID="group-game"
      />
      {kind === "letters" ? (
        <>
          <LetterTodayCard groupId={groupId} groupGame={groupToday} />
          <LetterExtraCard groupId={groupId} />
          {letterGames.length > 0 && <Heading>Group Letter Sets</Heading>}
          {letterGames.map((g) => <LetterGameItem key={g.id} g={g} showGroup={false} />)}
        </>
      ) : (
      <Card>
        <Heading>{active ? "Start another puzzle" : "Start a group puzzle"}</Heading>
        <PuzzlePicker groupId={groupId} size={PUZZLE_SIZE} />
        <Body muted style={{ fontSize: 14 }}>
          Starting uses one of your puzzles; everyone else joins free. {describeAllowance(allowance)}
        </Body>
      </Card>
      )}
      {kind === "crossword" && (
        <>
      <RaceCard groupId={groupId} />
      {(others.length > 0 || !active) && <Heading>{active ? "Earlier puzzles" : "Group puzzles"}</Heading>}
      {games.length === 0 && <Body muted>No puzzles yet.</Body>}
      {others.map((g) => (
        <Pressable
          key={g.id}
          // In progress: join in. Solved: a popup with its final scores (and a way into the puzzle).
          onPress={() => (g.completed_at ? toggle(g.id) : router.push(`/game/${g.id}`))}
          accessibilityRole="button"
          testID={`group-game-${g.id}`}
        >
          <Card style={{ flexDirection: "row", alignItems: "center" }}>
            <View style={{ flex: 1 }}>
              <Body style={{ fontWeight: "600" }}>{gameTitle(g.puzzles, g.started_at)}</Body>
              <Body muted style={{ fontSize: 14 }}>
                Started by {names[g.started_by] ?? "a former member"}
                {g.puzzles?.difficulty_score ? ` · difficulty ${g.puzzles.difficulty_score}/10` : ""}
              </Body>
            </View>
            <Body style={{ color: g.completed_at ? t.success : t.accent, fontWeight: "600" }}>{g.completed_at ? "Solved" : "Join in"}</Body>
          </Card>
        </Pressable>
      ))}
        </>
      )}
      {shownGame && (
        <Modal visible transparent animationType={Platform.OS === "web" ? "none" : "fade"} onRequestClose={() => setShown(null)}>
          <Pressable style={{ flex: 1, backgroundColor: "#0006", justifyContent: "center", padding: 16 }} onPress={() => setShown(null)} accessibilityLabel="Close">
            <Pressable onPress={() => {}} style={{ width: "100%", maxWidth: 380, maxHeight: "80%", alignSelf: "center", backgroundColor: t.card, borderColor: t.line, borderWidth: 1, borderRadius: 16 }} testID={`group-game-scores-${shownGame.id}`}>
              <ScrollView contentContainerStyle={{ padding: 18, gap: 10 }}>
                <Body style={{ fontSize: 18, fontWeight: "800" }}>{gameTitle(shownGame.puzzles, shownGame.started_at)}</Body>
                {!scores[shownGame.id] ? (
                  <Body muted style={{ fontSize: 14 }}>Loading scores…</Body>
                ) : scores[shownGame.id].length === 0 ? (
                  <Body muted style={{ fontSize: 14 }}>No points scored on this one.</Body>
                ) : (
                  <Scoreboard rows={scores[shownGame.id]} me={me} colors={colors} title="FINAL SCORES" />
                )}
                <Button small kind="secondary" title="Open puzzle" onPress={() => { setShown(null); router.push(`/game/${shownGame.id}?review=1`); }} testID={`open-game-${shownGame.id}`} />
                <Pressable onPress={() => setShown(null)} accessibilityRole="button" testID="group-game-scores-close" style={{ alignSelf: "center", paddingVertical: 6, paddingHorizontal: 16 }}>
                  <Body style={{ color: t.accent, fontWeight: "700" }}>Close</Body>
                </Pressable>
              </ScrollView>
            </Pressable>
          </Pressable>
        </Modal>
      )}
    </View>
  );
}
