import { useCallback, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { useFocusEffect, useRouter } from "expo-router";
import { supabase } from "../../lib/supabase";
import { useAuth } from "../../lib/auth";
import type { Group } from "../../lib/types";
import { Body, Button, Card, Heading, Screen } from "../../components/ui";
import { useTheme } from "../../lib/theme";
import { levelColor } from "../../components/PuzzlePicker";
import { useUnread } from "../../lib/unread";
import { Badge } from "../../components/Badge";

type Row = Group & { group_members: { count: number }[] };
type Progress = { group_id: string; game_id: string; title: string; size: number; level: string; filled: number; squares: number };
const LEVEL_NAME: Record<string, string> = { easy: "Easy", medium: "Medium", hard: "Hard", expert: "Expert" };

export default function Groups() {
  const router = useRouter();
  const { session } = useAuth();
  const t = useTheme();
  const [groups, setGroups] = useState<Row[]>([]);
  const [progress, setProgress] = useState<Record<string, Progress>>({});
  const unread = useUnread();

  useFocusEffect(
    useCallback(() => {
      supabase
        .from("groups")
        .select("*, group_members(count)")
        .order("created_at", { ascending: false })
        .then(({ data }) => setGroups((data as any) ?? []));
      // Each group's puzzle in progress and how full it is.
      unread.refresh();
      supabase.rpc("my_group_progress").then(({ data }) => {
        const map: Record<string, Progress> = {};
        for (const r of (data as Progress[]) ?? []) map[r.group_id] = r;
        setProgress(map);
      });
    }, []),
  );

  return (
    <Screen>
      <Button title="New group" onPress={() => router.push("/new-group")} testID="new-group" />
      <Heading>Your groups</Heading>
      {groups.length === 0 && <Body muted>You're not in any groups yet. Make one with your friends.</Body>}
      {groups.map((g) => (
        // The name opens the group; "Join" (a separate button, not inside it) opens its puzzle.
        <Card key={g.id}>
          <Pressable onPress={() => router.push(`/group/${g.id}`)} accessibilityRole="button" testID={`group-${g.id}`} style={{ gap: 4 }}>
            <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flexShrink: 1 }}>
                <Body style={{ fontWeight: "600" }}>{g.name}</Body>
                <Badge count={unread.counts[g.id] ?? 0} testID={`unread-${g.id}`} />
              </View>
              {g.owner_id === session?.user.id && <Body muted style={{ fontSize: 14 }}>Owner</Body>}
            </View>
            <Body muted style={{ fontSize: 14 }}>
              {g.group_members[0]?.count ?? 0} member{g.group_members[0]?.count === 1 ? "" : "s"}
            </Body>
          </Pressable>
          {progress[g.id] && <ActivePuzzle p={progress[g.id]} color={levelColor(progress[g.id].level, t)} onJoin={() => router.push(`/game/${progress[g.id].game_id}`)} />}
        </Card>
      ))}
    </Screen>
  );
}

/** The group's puzzle in progress: how much is filled in (not how much is right), and a way straight in. */
function ActivePuzzle({ p, color, onJoin }: { p: Progress; color: string; onJoin: () => void }) {
  const t = useTheme();
  const pct = p.squares ? Math.round((100 * p.filled) / p.squares) : 0;
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 10, marginTop: 4 }} testID={`progress-${p.group_id}`}>
      <View style={{ flex: 1, gap: 4 }}>
        <Text style={{ color: t.text, fontSize: 14 }}>
          <Text style={{ color, fontWeight: "700" }}>{LEVEL_NAME[p.level] ?? p.level}</Text> {p.size}×{p.size} in progress · {pct}% filled
        </Text>
        <View style={{ height: 6, borderRadius: 3, backgroundColor: t.line, overflow: "hidden" }}>
          <View style={{ width: `${pct}%`, height: 6, backgroundColor: color }} />
        </View>
      </View>
      <Button small kind="secondary" title="Join" onPress={onJoin} testID={`join-${p.group_id}`} />
    </View>
  );
}
