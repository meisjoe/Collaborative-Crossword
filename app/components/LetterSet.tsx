import { useCallback, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { useFocusEffect, useRouter } from "expo-router";
import Ionicons from "@expo/vector-icons/Ionicons";
import { supabase } from "../lib/supabase";
import { useTheme } from "../lib/theme";
import { describeAllowance, useAllowance } from "../lib/play";
import { LETTER_GAME, useStartLetters, type LetterGameRow } from "../lib/letters";
import { Body, Button, Card, ErrorText, Heading } from "./ui";

export type LetterToday = {
  day: string;
  total_words: number;
  game_id: string | null;
  completed_at: string | null;
  found: number;
  /** Words to find yourself in a day's letters for the day to count toward the streak. */
  goal: number;
  /** Words I've found today (solo and group games). */
  my_words_today: number;
  streak: number;
  best_streak: number;
};

export function useLetterToday() {
  const [today, setToday] = useState<LetterToday | null>(null);
  useFocusEffect(
    useCallback(() => {
      supabase.rpc("my_letter_today").then(({ data }) => data && setToday(data as LetterToday));
    }, []),
  );
  return today;
}

/** Letter games to list: mine (solo and groups'), or one group's. */
export function useLetterGames(groupId?: string) {
  const [games, setGames] = useState<LetterGameRow[]>([]);
  useFocusEffect(
    useCallback(() => {
      supabase.rpc("my_letter_games", { g: groupId ?? null, max_rows: 20 }).then(({ data }) => data && setGames(data as LetterGameRow[]));
    }, [groupId]),
  );
  return games;
}

/** A short status line for today's Letter Set. */
export function letterTodayStatus(t: LetterToday | null) {
  if (!t) return "";
  if (t.streak > 0) return `${t.streak}-day streak`;
  if (t.completed_at) return "Solved today";
  if (t.game_id) return `${t.found} of ${t.total_words} words`;
  return "New letters today";
}

/** The streak: how long it is, and today's progress toward keeping it. */
export function LetterStreak({ today, compact = false }: { today: LetterToday | null; compact?: boolean }) {
  const t = useTheme();
  if (!today) return null;
  const kept = today.my_words_today >= today.goal;
  const text =
    today.streak > 0
      ? `${today.streak}-day streak${kept ? " · kept today" : ` · find ${today.goal - today.my_words_today} more word${today.goal - today.my_words_today === 1 ? "" : "s"} today to keep it`}`
      : kept
        ? "Streak started! Come back tomorrow."
        : `Find ${today.goal} words today to start a streak (${today.my_words_today} so far)`;
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }} testID="letters-streak" accessibilityLabel={text}>
      <Ionicons name={today.streak > 0 || kept ? "flame" : "flame-outline"} size={compact ? 16 : 22} color={today.streak > 0 || kept ? "#ea580c" : t.muted} />
      <Text style={{ color: today.streak > 0 || kept ? t.text : t.muted, fontSize: compact ? 13 : 14, flexShrink: 1 }}>{text}</Text>
      {!compact && today.best_streak > today.streak && <Text style={{ color: t.muted, fontSize: 13 }}>Best {today.best_streak}</Text>}
    </View>
  );
}

/** Today's letters: free every day, solo (or with a group when groupId is given). */
export function LetterTodayCard({ groupId, groupGame }: { groupId?: string; groupGame?: LetterGameRow | null }) {
  const t = useTheme();
  const today = useLetterToday();
  const { start, busy, error } = useStartLetters();
  const found = groupId ? groupGame?.found ?? 0 : today?.found ?? 0;
  const total = groupId ? groupGame?.total_words ?? today?.total_words ?? 0 : today?.total_words ?? 0;
  const started = groupId ? !!groupGame : !!today?.game_id;
  const done = groupId ? !!groupGame?.completed_at : !!today?.completed_at;
  return (
    <Card style={{ gap: 8 }}>
      <Heading>{groupId ? "Today's letters, together" : "Today's letters"}</Heading>
      <LetterStreak today={today} />
      <Body muted style={{ fontSize: 14 }}>
        {groupId
          ? "A bigger set of letters for the group to share: find every common word of 4 to 7 letters, using each letter once. Free every day: it doesn't use one of your puzzles."
          : "Find every common word of 4 to 7 letters you can make from 7 letters, using each letter once. Free every day: it doesn't use one of your puzzles."}
      </Body>
      {started && total > 0 && (
        <View style={{ gap: 4 }}>
          <Text style={{ color: t.text, fontSize: 14 }}>{done ? `All ${total} words found` : `${found} of ${total} words found`}</Text>
          <View style={{ height: 6, borderRadius: 3, backgroundColor: t.line, overflow: "hidden" }}>
            <View style={{ height: 6, width: `${Math.round((100 * found) / total)}%`, backgroundColor: done ? t.success : t.accent }} />
          </View>
        </View>
      )}
      <Button
        title={done ? "See today's words" : started ? "Continue" : groupId ? "Play today's letters together" : "Play today's letters"}
        onPress={() => start({ groupId, daily: true })}
        disabled={busy}
        testID={groupId ? "letters-group-today" : "letters-today"}
      />
      <ErrorText>{error}</ErrorText>
    </Card>
  );
}

/** An extra Letter Set beyond today's: uses one puzzle from the daily allowance. */
export function LetterExtraCard({ groupId }: { groupId?: string }) {
  const { allowance } = useAllowance();
  const { start, busy, error } = useStartLetters();
  return (
    <Card style={{ gap: 8 }}>
      <Heading>{groupId ? "Another Letter Set" : "Extra Letter Set"}</Heading>
      <Body muted style={{ fontSize: 14 }}>
        New letters whenever you like. Each one uses one of your puzzles, the same as starting a crossword{groupId ? "; everyone else joins free" : ""}.
      </Body>
      <Button kind="secondary" title="Start new letters" onPress={() => start({ groupId, daily: false })} disabled={busy} testID={groupId ? "letters-group-extra" : "letters-extra"} />
      <Body muted style={{ fontSize: 14 }}>{describeAllowance(allowance)}</Body>
      <ErrorText>{error}</ErrorText>
    </Card>
  );
}

/** One Letter Set in a list. */
export function LetterGameItem({ g, showGroup = true }: { g: LetterGameRow; showGroup?: boolean }) {
  const t = useTheme();
  const router = useRouter();
  const when = g.daily
    ? new Date(g.daily + "T12:00:00").toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" })
    : new Date(g.started_at).toLocaleDateString(undefined, { month: "short", day: "numeric" });
  return (
    <Pressable onPress={() => router.push(`/letters/${g.id}`)} accessibilityRole="button" testID={`letters-game-${g.id}`}>
      <Card style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
        <View style={{ flex: 1, gap: 2 }}>
          <Body style={{ fontWeight: "600", letterSpacing: 2 }}>{g.letters.split("").join(" ")}</Body>
          <Body muted style={{ fontSize: 14 }}>
            {g.daily ? "Daily" : "Extra"} · {when}
            {showGroup ? (g.group_name ? ` · With ${g.group_name}` : " · Solo") : ""} · {g.found} of {g.total_words} words
          </Body>
        </View>
        <Body style={{ color: g.completed_at ? t.success : t.accent, fontWeight: "600" }}>{g.completed_at ? "Solved" : "Continue"}</Body>
      </Card>
    </Pressable>
  );
}

/** The two games, as tiles at the top of the Play tab. */
export type GameKind = "crossword" | "letters";
export function GameTiles({ value, onChange, crosswordStatus, lettersStatus }: { value: GameKind; onChange: (g: GameKind) => void; crosswordStatus: string; lettersStatus: string }) {
  const t = useTheme();
  const tile = (kind: GameKind, name: string, icon: keyof typeof Ionicons.glyphMap, status: string) => {
    const on = value === kind;
    return (
      <Pressable
        onPress={() => onChange(kind)}
        accessibilityRole="tab"
        accessibilityState={{ selected: on }}
        accessibilityLabel={`${name}. ${status}`}
        testID={`game-tile-${kind}`}
        style={{ flex: 1, padding: 14, borderRadius: 14, borderWidth: on ? 2 : 1, borderColor: on ? t.accent : t.line, backgroundColor: t.card, gap: 6 }}
      >
        <Ionicons name={icon} size={26} color={on ? t.accent : t.text} />
        <Text style={{ color: t.text, fontSize: 17, fontWeight: "800" }}>{name}</Text>
        <Text style={{ color: t.muted, fontSize: 13 }} numberOfLines={1}>{status || " "}</Text>
      </Pressable>
    );
  };
  return (
    <View style={{ flexDirection: "row", gap: 10 }} accessibilityRole="tablist">
      {tile("crossword", "Crossword", "grid-outline", crosswordStatus)}
      {tile("letters", LETTER_GAME, "text-outline", lettersStatus)}
    </View>
  );
}
