import { useCallback, useState } from "react";
import { useFocusEffect } from "expo-router";
import { supabase } from "./supabase";
import type { LeaderRow, Prize, Region } from "./types";

export type Scope = "global" | "region" | "friends";

export function useRegions() {
  const [regions, setRegions] = useState<Region[]>([]);
  useFocusEffect(
    useCallback(() => {
      supabase
        .from("regions")
        .select("*")
        .order("sort")
        .order("name")
        .then(({ data }) => setRegions(data ?? []));
    }, []),
  );
  return regions;
}

export function useLeaderboard(scope: Scope) {
  const [rows, setRows] = useState<LeaderRow[]>([]);
  const [resetsAt, setResetsAt] = useState<string | null>(null);
  const [weekRegion, setWeekRegion] = useState<{ code: string; name: string; short: string } | null>(null);
  const [prize, setPrize] = useState<Prize | null>(null);
  const [winners, setWinners] = useState<{ region: string; region_name: string; display_name: string; points: number }[]>([]);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    const [board, reset, latest, last] = await Promise.all([
      supabase.rpc("leaderboard", { scope }),
      supabase.rpc("my_week_info"),
      supabase.rpc("my_latest_prize"),
      supabase.rpc("weekly_winners"),
    ]);
    setRows((board.data as LeaderRow[]) ?? []);
    const info = reset.data as { resets_at: string; board_region: string | null; region_name: string | null; region_short_name: string | null } | null;
    setResetsAt(info?.resets_at ?? null);
    setWeekRegion(
      info?.board_region && info.region_name
        ? { code: info.board_region, name: info.region_name, short: info.region_short_name ?? info.region_name }
        : null,
    );
    const p = latest.data as Prize | null;
    setPrize(p && p.week ? p : null);
    setWinners((last.data as any[]) ?? []);
    setLoading(false);
  }, [scope]);

  useFocusEffect(
    useCallback(() => {
      load();
    }, [load]),
  );
  return { rows, resetsAt, weekRegion, prize, winners, loading, reload: load };
}

export function timeUntil(iso: string | null) {
  if (!iso) return "";
  const s = Math.max(0, (new Date(iso).getTime() - Date.now()) / 1000);
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  return d ? `${d}d ${h}h` : h ? `${h}h ${m}m` : `${m}m`;
}
