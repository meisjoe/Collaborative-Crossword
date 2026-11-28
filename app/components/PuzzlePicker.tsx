import { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, Pressable, Text, View } from "react-native";
import { supabase } from "../lib/supabase";
import { useTheme } from "../lib/theme";
import { useStartGame } from "../lib/play";
import { useAuth } from "../lib/auth";
import { Body, Button, ErrorText } from "./ui";

export type PuzzleChoice = {
  puzzle_id: string;
  title: string;
  size: number;
  level: "easy" | "medium" | "hard";
  difficulty_score: number;
  minutes: number;
};

const LEVELS: { key: PuzzleChoice["level"]; label: string; range: string }[] = [
  { key: "easy", label: "Easy", range: "1–3" },
  { key: "medium", label: "Medium", range: "4–6" },
  { key: "hard", label: "Hard", range: "7–10" },
];

export function levelColor(level: string, t: ReturnType<typeof useTheme>) {
  return level === "easy" ? t.success : level === "medium" ? t.gold : t.wrong;
}

/**
 * Three puzzles to choose from at a size: one Easy, one Medium, one Hard.
 * Only puzzles nobody playing has seen before. "Show others" swaps them out.
 */
export function PuzzlePicker({ groupId, size, onStarted }: { groupId?: string | null; size: number; onStarted?: () => void }) {
  const t = useTheme();
  const { start, busy, error } = useStartGame();
  const { session } = useAuth();
  const [choices, setChoices] = useState<PuzzleChoice[] | null>(null);
  const [shown, setShown] = useState<string[]>([]);
  const [loadError, setLoadError] = useState("");

  const load = useCallback(
    async (skip: string[]) => {
      setChoices(null);
      setLoadError("");
      const { data, error } = await supabase.rpc("puzzle_choices", { g: groupId ?? null, want_size: size, skip });
      if (error) return setLoadError(error.message);
      const list = (data as PuzzleChoice[]) ?? [];
      setChoices(list);
      setShown((prev) => [...new Set([...skip, ...prev, ...list.map((c) => c.puzzle_id)])]);
    },
    [groupId, size],
  );

  useEffect(() => {
    if (!session) return; // wait until signed in
    setShown([]);
    load([]);
  }, [load, session]);

  async function pick(c: PuzzleChoice) {
    const game = await start({ groupId, puzzleId: c.puzzle_id });
    if (game) onStarted?.();
  }

  if (!choices) {
    return loadError ? <ErrorText>{loadError}</ErrorText> : <ActivityIndicator color={t.accent} />;
  }

  return (
    <View style={{ gap: 10 }} testID="puzzle-picker">
      {LEVELS.map(({ key, label, range }) => {
        const c = choices.find((x) => x.level === key);
        const color = levelColor(key, t);
        return (
          <Pressable
            key={key}
            disabled={!c || busy}
            onPress={() => c && pick(c)}
            accessibilityRole="button"
            accessibilityLabel={c ? `${label} puzzle, difficulty ${c.difficulty_score} of 10, about ${c.minutes} minutes` : `No new ${label} puzzles`}
            testID={`choice-${key}`}
            style={({ pressed }) => ({
              flexDirection: "row",
              alignItems: "center",
              gap: 12,
              padding: 12,
              borderRadius: 12,
              borderWidth: 1,
              borderColor: t.line,
              borderLeftWidth: 5,
              borderLeftColor: color,
              backgroundColor: pressed ? t.selectedWord : t.card,
              opacity: c ? 1 : 0.5,
            })}
          >
            <View style={{ flex: 1, gap: 2 }}>
              <Text style={{ color: t.text, fontSize: 17, fontWeight: "700" }}>
                {label} <Text style={{ color: t.muted, fontWeight: "500", fontSize: 14 }}>({range})</Text>
              </Text>
              <Text style={{ color: t.muted, fontSize: 14 }}>
                {c ? `${c.size}×${c.size} · about ${c.minutes} min` : "No new puzzles at this level and size"}
              </Text>
            </View>
            {c && (
              <View style={{ alignItems: "center" }}>
                <Text style={{ color, fontSize: 22, fontWeight: "800" }} testID={`score-${key}`}>
                  {c.difficulty_score}
                </Text>
                <Text style={{ color: t.muted, fontSize: 11 }}>of 10</Text>
              </View>
            )}
          </Pressable>
        );
      })}
      <Button small kind="secondary" title="Show others" onPress={() => load(shown)} disabled={busy} testID="show-others" />
      <ErrorText>{error}</ErrorText>
      {groupId ? <Body muted style={{ fontSize: 13 }}>Only puzzles nobody in the group has seen.</Body> : null}
    </View>
  );
}
