import { useCallback, useState } from "react";
import { useRouter } from "expo-router";
import { supabase } from "./supabase";
import { friendlyError, isLimitError } from "./errors";

/** The game's name in the app. */
export const LETTER_GAME = "Letter Set";

export type LetterFind = { word: string; user_id: string | null; points: number; bonus: boolean; found_at: string };
export type LetterPlayer = { id: string; name: string; color: string | null };
export type LetterState = {
  id: string;
  group_id: string | null;
  group_name: string | null;
  daily: string | null;
  started_at: string;
  completed_at: string | null;
  letters: string;
  counts: Record<string, number>;
  total_words: number;
  total_points: number;
  finds: LetterFind[];
  /** Each length's required words A to Z: the word if found, null if not. */
  slots: Record<string, (string | null)[]>;
  /** The letters shown so far of each hinted, unfound word (same places as slots). */
  firsts?: Record<string, (string | null)[]>;
  players: LetterPlayer[];
};
export type LetterGameRow = {
  id: string;
  group_id: string | null;
  group_name: string | null;
  daily: string | null;
  started_at: string;
  completed_at: string | null;
  letters: string;
  total_words: number;
  found: number;
};
export type SubmitResult = {
  result: "found" | "bonus" | "already" | "too_short" | "bad_letters" | "not_a_word" | "finished";
  word: string;
  points?: number;
  by?: string | null;
};

/** Start (or reopen) a Letter Set and go to it. Extra games beyond today's go to the paywall when none are left. */
export function useStartLetters() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const start = useCallback(
    async (opts: { groupId?: string | null; daily: boolean }) => {
      setBusy(true);
      setError("");
      const { data, error } = await supabase.rpc("start_letter_game", { g: opts.groupId ?? null, daily: opts.daily });
      setBusy(false);
      if (error) {
        if (isLimitError(error)) router.push("/paywall");
        else setError(friendlyError(error));
        return null;
      }
      router.push(`/letters/${(data as { id: string }).id}`);
      return data;
    },
    [router],
  );
  return { start, busy, error };
}

/** Points for a word: 1 for 4 letters, one more per extra letter, +3 for using every tile (same as the server). */
export const wordPoints = (w: string, letters: string) => w.length - 3 + (new Set(w).size === letters.length ? 3 : 0);

/** Colors for players who haven't picked one (solo games, or before a color is set). */
export const FALLBACK_COLORS = ["#2e9e6b", "#8e3fbf", "#d4540f", "#1f6fb2", "#c2185b", "#6d7a12"];

/** A word as players see it: lower case. Words with an apostrophe show without it (dont, youre), as typed. */
export const showWord = (w: string) => w.toLowerCase();
