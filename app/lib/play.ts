import { useCallback, useEffect, useState } from "react";
import { useFocusEffect, useRouter } from "expo-router";
import { supabase } from "./supabase";
import { useAuth } from "./auth";
import { friendlyError, isLimitError } from "./errors";
import type { Allowance, Difficulty, Game } from "./types";

export function useAllowance() {
  const [allowance, setAllowance] = useState<Allowance | null>(null);
  const { session } = useAuth();
  const refresh = useCallback(async () => {
    if (!session) return; // wait until signed in
    const { data } = await supabase.rpc("my_allowance");
    if (data) setAllowance(data as Allowance);
  }, [session]);
  useFocusEffect(
    useCallback(() => {
      refresh();
    }, [refresh]),
  );
  return { allowance, refresh };
}

export function describeAllowance(a: Allowance | null) {
  if (!a) return "";
  if (a.subscribed) return "Unlimited puzzles";
  if (a.gift_until === "forever") return "Unlimited puzzles (free, no end date)";
  if (a.gift_until) return `Unlimited puzzles until ${new Date(a.gift_until).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" })} (free)`;
  if (a.prize_until) return `Unlimited puzzles until ${new Date(a.prize_until).toLocaleDateString(undefined, { weekday: "long", month: "short", day: "numeric" })} (weekly prize)`;
  const left = Math.max(0, a.free_per_day - a.free_used_today);
  const free = `${left} of ${a.free_per_day} free puzzles left today`;
  return a.credits ? `${free} · ${a.credits} puzzle credit${a.credits === 1 ? "" : "s"}` : free;
}

/** Start a puzzle; sends people to the paywall if they're out of free ones. */
export function useStartGame() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const start = useCallback(
    async (opts: { groupId?: string | null; size?: number; difficulty?: Difficulty; puzzleId?: string }) => {
      setBusy(true);
      setError("");
      const { data, error } = await supabase.rpc("start_game", {
        g: opts.groupId ?? null,
        want_size: opts.size ?? null,
        want_difficulty: opts.difficulty ?? null,
        want_puzzle: opts.puzzleId ?? null,
      });
      setBusy(false);
      if (error) {
        if (isLimitError(error)) router.push("/paywall");
        else setError(friendlyError(error));
        return null;
      }
      const game = data as Game;
      router.push(`/game/${game.id}`);
      return game;
    },
    [router],
  );
  return { start, busy, error };
}

// Full-size 15x15 is the default: room for a group to solve together for a while.
export const DEFAULT_SIZE = 15;
export const SIZES = [
  { value: 15, label: "Full 15×15" },
  { value: 9, label: "9×9" },
  { value: 7, label: "7×7" },
  { value: 5, label: "Mini 5×5" },
];
export const DIFFICULTIES: { value: Difficulty; label: string }[] = [
  { value: "easy", label: "Easy" },
  { value: "medium", label: "Medium" },
  { value: "hard", label: "Hard" },
];

export function timeAgo(iso: string) {
  const s = (Date.now() - new Date(iso).getTime()) / 1000;
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
}

export function useMountEffect(fn: () => void | (() => void)) {
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(fn, []);
}
