import { useCallback, useEffect, useState } from "react";
import { supabase } from "./supabase";
import type { Dir } from "./puzzle";

export type WordValue = {
  dir: Dir;
  number: number;
  base_points: number;
  multiplier: number;
  points: number;
  hints_left: number;
  scored: boolean;
};
export type Hint = { id: number; dir: Dir; number: number; clue: string; used_by: string | null };

const key = (dir: string, number: number) => `${dir}:${number}`;

/**
 * What each word in a game is worth right now, and the hints shown so far.
 * Kept live: when anyone in the group uses help, everyone sees it.
 */
export function useGameHelp(gameId: string) {
  const [values, setValues] = useState<Record<string, WordValue>>({});
  const [hints, setHints] = useState<Hint[]>([]);

  const load = useCallback(async () => {
    const [{ data: v }, { data: h }] = await Promise.all([
      supabase.rpc("word_values", { gm: gameId }),
      supabase.from("game_hints").select("id, dir, number, clue, used_by").eq("game_id", gameId).order("id"),
    ]);
    const map: Record<string, WordValue> = {};
    for (const w of (v as WordValue[]) ?? []) map[key(w.dir, w.number)] = { ...w, multiplier: Number(w.multiplier) };
    setValues(map);
    setHints((h as Hint[]) ?? []);
  }, [gameId]);

  useEffect(() => {
    load();
    const ch = supabase
      .channel(`help-${gameId}-${Math.random().toString(36).slice(2)}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "game_word_help", filter: `game_id=eq.${gameId}` }, load)
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "game_hints", filter: `game_id=eq.${gameId}` }, load)
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "score_events", filter: `game_id=eq.${gameId}` }, load)
      .subscribe();
    return () => {
      supabase.removeChannel(ch);
    };
  }, [gameId, load]);

  const valueOf = (dir: Dir, number: number) => values[key(dir, number)];
  const hintsFor = (dir: Dir, number: number) => hints.filter((h) => h.dir === dir && h.number === number);
  return { valueOf, hintsFor, reload: load };
}

/** Short description of why a word is worth less, e.g. "1 hint, checked". */
export function penaltyNote(v: WordValue | undefined, hintCount: number) {
  if (!v || v.multiplier >= 1) return "";
  if (v.multiplier === 0) return "revealed";
  const parts = [];
  if (hintCount) parts.push(`${hintCount} hint${hintCount > 1 ? "s" : ""}`);
  const hintFactor = Math.max(0, 1 - 0.25 * hintCount);
  if (v.multiplier < hintFactor - 1e-9) parts.push("had a mistake");
  return parts.join(", ");
}
