import { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, Pressable, Text, View } from "react-native";
import { supabase } from "../lib/supabase";
import { useTheme } from "../lib/theme";
import Svg, { Rect } from "react-native-svg";
import { useStartGame } from "../lib/play";
import { useAuth } from "../lib/auth";
import { Body, Button, ErrorText } from "./ui";

export type PuzzleChoice = {
  puzzle_id: string;
  title: string;
  size: number;
  level: "easy" | "medium" | "hard" | "expert";
  difficulty_score: number;
  minutes: number;
  grid?: (number | "#")[][];
};

/** A puzzle's black-square pattern, small, so different puzzles look different. */
function GridThumb({ grid, size = 44 }: { grid?: (number | "#")[][]; size?: number }) {
  const t = useTheme();
  if (!grid?.length) return null;
  const n = grid.length;
  return (
    <Svg width={size} height={size} viewBox={`0 0 ${n} ${n}`}>
      <Rect x={0} y={0} width={n} height={n} fill="#fff" stroke={t.line} strokeWidth={0.3} />
      {grid.flatMap((row, r) => row.map((v, c) => (v === "#" ? <Rect key={r * n + c} x={c} y={r} width={1} height={1} fill="#1d1d1b" /> : null)))}
    </Svg>
  );
}

const LEVELS: { key: PuzzleChoice["level"]; label: string; range: string }[] = [
  { key: "easy", label: "Easy", range: "1–3" },
  { key: "medium", label: "Medium", range: "4–6" },
  { key: "hard", label: "Hard", range: "7–10" },
  { key: "expert", label: "Expert", range: "21×21" },
];

type PuzzleRequest = { id: number; level: PuzzleChoice["level"]; status: string; size: number; group_id: string | null; error: string | null };

export function levelColor(level: string, t: ReturnType<typeof useTheme>) {
  return level === "easy" ? t.success : level === "medium" ? t.gold : level === "expert" ? t.expert : t.wrong;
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
  const [making, setMaking] = useState<Record<string, boolean>>({}); // level -> a new one is being made
  const [makeError, setMakeError] = useState("");
  const [swapNote, setSwapNote] = useState("");

  const load = useCallback(
    async (skip: string[]) => {
      setChoices(null);
      setLoadError("");
      const { data, error } = await supabase.rpc("puzzle_choices", { g: groupId ?? null, want_size: size, skip });
      if (error) return setLoadError(error.message);
      const list = (data as PuzzleChoice[]) ?? [];
      setChoices(list);
      setSwapNote(skip.length && list.every((c) => skip.includes(c.puzzle_id)) ? "No other puzzles to show right now. These are all that are ready." : "");
      setShown((prev) => [...new Set([...skip, ...prev, ...list.map((c) => c.puzzle_id)])]);
    },
    [groupId, size],
  );

  useEffect(() => {
    if (!session) return; // wait until signed in
    setShown([]);
    load([]);
  }, [load, session]);

  // New puzzles being made for these players at this size.
  const refreshMaking = useCallback(async () => {
    const { data } = await supabase.rpc("my_open_puzzle_requests", { g: groupId ?? null, want_size: size });
    const open: Record<string, boolean> = {};
    for (const r of (data as PuzzleRequest[]) ?? []) open[r.level] = true;
    setMaking(open);
    return open;
  }, [groupId, size]);

  // A new puzzle is ready: fill the empty card(s), leave the others alone.
  const fillMissing = useCallback(async () => {
    const { data } = await supabase.rpc("puzzle_choices", { g: groupId ?? null, want_size: size, skip: [] });
    const fresh = (data as PuzzleChoice[]) ?? [];
    setChoices((prev) => {
      const have = prev ?? [];
      const added = fresh.filter((f) => !have.some((c) => c.level === f.level));
      setShown((s) => [...new Set([...s, ...added.map((c) => c.puzzle_id)])]);
      return [...have, ...added];
    });
  }, [groupId, size]);

  useEffect(() => {
    if (!session) return;
    refreshMaking();
    const onChange = async (r: PuzzleRequest) => {
      // Expert requests are always 21x21; the others are at this picker's size.
      if ((r.size !== size && r.level !== "expert") || (r.group_id ?? null) !== (groupId ?? null)) return;
      if (r.status === "done") await fillMissing();
      if (r.status === "failed") setMakeError("Couldn't make that puzzle. Please try again.");
      refreshMaking();
    };
    const ch = supabase
      .channel(`requests-${groupId ?? "solo"}-${Math.random().toString(36).slice(2)}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "puzzle_requests" }, (p) => onChange(p.new as PuzzleRequest))
      .subscribe();
    return () => {
      supabase.removeChannel(ch);
    };
  }, [session, groupId, size, refreshMaking, fillMissing]);

  // Backup for a dropped live connection: check now and then while one is being made.
  const anyMaking = Object.values(making).some(Boolean);
  useEffect(() => {
    if (!anyMaking) return;
    const timer = setInterval(async () => {
      const before = making;
      const open = await refreshMaking();
      if (Object.keys(before).some((l) => before[l] && !open[l])) fillMissing();
    }, 5000);
    return () => clearInterval(timer);
  }, [anyMaking, making, refreshMaking, fillMissing]);

  async function makeNew(level: PuzzleChoice["level"]) {
    setMakeError("");
    setMaking((m) => ({ ...m, [level]: true }));
    const { error } = await supabase.rpc("request_puzzle", { g: groupId ?? null, want_size: size, want_level: level });
    if (error) {
      setMaking((m) => ({ ...m, [level]: false }));
      setMakeError(
        error.message.includes("too_many_puzzle_requests")
          ? "You've asked for a lot of new puzzles today. Try again tomorrow."
          : error.message,
      );
    }
  }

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
        if (!c) {
          return (
            <View
              key={key}
              testID={`choice-${key}`}
              style={{
                flexDirection: "row",
                alignItems: "center",
                gap: 12,
                padding: 12,
                borderRadius: 12,
                borderWidth: 1,
                borderColor: t.line,
                borderLeftWidth: 5,
                borderLeftColor: color,
                backgroundColor: t.card,
              }}
            >
              <View style={{ flex: 1, gap: 2 }}>
                <Text style={{ color: t.text, fontSize: 17, fontWeight: "700" }}>
                  {label} <Text style={{ color: t.muted, fontWeight: "500", fontSize: 14 }}>({range})</Text>
                </Text>
                <Text style={{ color: t.muted, fontSize: 14 }} testID={making[key] ? `making-${key}` : undefined}>
                  {making[key] ? `Making your puzzle… (usually ${key === "expert" ? "2–5 minutes" : key === "hard" ? "2–3 minutes" : size >= 13 ? "1–2 minutes" : "under a minute"})` : groupId ? "Everyone's seen these. Make a fresh one?" : "You've seen these. Make a fresh one?"}
                </Text>
              </View>
              {making[key] ? (
                <ActivityIndicator color={color} />
              ) : (
                <Button small kind="secondary" title="Make a new one" onPress={() => makeNew(key)} testID={`make-${key}`} />
              )}
            </View>
          );
        }
        return (
          <Pressable
            key={key}
            disabled={busy}
            onPress={() => pick(c)}
            accessibilityRole="button"
            accessibilityLabel={`${label} puzzle, difficulty ${c.difficulty_score} of 10, about ${c.minutes} minutes`}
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
            })}
          >
            <GridThumb grid={c.grid} />
            <View style={{ flex: 1, gap: 2 }}>
              <Text style={{ color: t.text, fontSize: 17, fontWeight: "700" }}>
                {label} <Text style={{ color: t.muted, fontWeight: "500", fontSize: 14 }}>({range})</Text>
              </Text>
              <Text style={{ color: t.muted, fontSize: 14 }}>
                {c.size}×{c.size} · about {c.minutes} min
              </Text>
            </View>
            <View style={{ alignItems: "center" }}>
              <Text style={{ color, fontSize: 22, fontWeight: "800" }} testID={`score-${key}`}>
                {c.difficulty_score}
              </Text>
              <Text style={{ color: t.muted, fontSize: 11 }}>of 10</Text>
            </View>
          </Pressable>
        );
      })}
      <Button small kind="secondary" title="Show others" onPress={() => load(shown)} disabled={busy} testID="show-others" />
      {swapNote ? <Body muted style={{ fontSize: 13 }} testID="swap-note">{swapNote}</Body> : null}
      <ErrorText>{error || makeError}</ErrorText>
      {groupId ? <Body muted style={{ fontSize: 13 }}>Only puzzles nobody in the group has seen.</Body> : null}
    </View>
  );
}
