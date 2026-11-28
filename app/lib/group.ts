import { useCallback, useEffect, useState } from "react";
import { supabase } from "./supabase";
import { PLAYER_COLORS } from "./theme";
import type { Group, Profile } from "./types";

export type GroupData = {
  group: Group | null;
  members: (Profile & { joined_at: string })[];
  names: Record<string, string>;
  colors: Record<string, string>;
  missing: boolean;
  reload: () => Promise<void>;
};

/** A group with its members, kept up to date as people join, leave or ownership changes. */
export function useGroup(groupId: string | null | undefined): GroupData {
  const [group, setGroup] = useState<Group | null>(null);
  const [members, setMembers] = useState<(Profile & { joined_at: string })[]>([]);
  const [missing, setMissing] = useState(false);

  const reload = useCallback(async () => {
    if (!groupId) return;
    const { data: g } = await supabase.from("groups").select("*").eq("id", groupId).maybeSingle();
    if (!g) {
      setMissing(true);
      return;
    }
    setGroup(g);
    const { data: rows } = await supabase
      .from("group_members")
      .select("joined_at, profiles(*)")
      .eq("group_id", groupId)
      .order("joined_at");
    setMembers((rows ?? []).map((r: any) => ({ ...r.profiles, joined_at: r.joined_at })));
  }, [groupId]);

  useEffect(() => {
    if (!groupId) return;
    reload();
    const ch = supabase
      .channel(`group-${groupId}-${Math.random().toString(36).slice(2)}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "group_members", filter: `group_id=eq.${groupId}` }, () => reload())
      .on("postgres_changes", { event: "*", schema: "public", table: "groups", filter: `id=eq.${groupId}` }, () => reload())
      .subscribe();
    return () => {
      supabase.removeChannel(ch);
    };
  }, [groupId, reload]);

  const names: Record<string, string> = {};
  const colors: Record<string, string> = {};
  members.forEach((m, i) => {
    names[m.id] = m.display_name;
    colors[m.id] = PLAYER_COLORS[i % PLAYER_COLORS.length];
  });
  return { group, members, names, colors, missing, reload };
}
