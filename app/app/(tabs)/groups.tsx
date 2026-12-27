import { useCallback, useEffect, useMemo, useState } from "react";
import { Pressable, Text, TextInput, View } from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import Ionicons from "@expo/vector-icons/Ionicons";
import { useFocusEffect, useRouter } from "expo-router";
import { supabase } from "../../lib/supabase";
import { useAuth } from "../../lib/auth";
import type { Group } from "../../lib/types";
import { Body, Card, Chips, Heading, Screen } from "../../components/ui";
import { useTheme } from "../../lib/theme";
import { levelColor } from "../../components/PuzzlePicker";
import { useUnread } from "../../lib/unread";
import { Badge } from "../../components/Badge";

type Row = Group & { group_members: { count: number }[] };
type Progress = { group_id: string; game_id: string; title: string; size: number; level: string; filled: number; squares: number };
type Sort = "recent" | "az";
const SORT_KEY = "groups-sort";
const LEVEL_NAME: Record<string, string> = { easy: "Easy", medium: "Medium", hard: "Hard", expert: "Expert" };

export default function Groups() {
  const router = useRouter();
  const { session } = useAuth();
  const t = useTheme();
  const [groups, setGroups] = useState<Row[]>([]);
  const [progress, setProgress] = useState<Record<string, Progress>>({});
  const unread = useUnread();
  const [activity, setActivity] = useState<Record<string, string>>({});
  const [sort, setSort] = useState<Sort>("recent");
  const [query, setQuery] = useState("");

  // Remember the chosen order on this device.
  useEffect(() => {
    AsyncStorage.getItem(SORT_KEY).then((v) => v === "az" && setSort("az"));
  }, []);
  const chooseSort = (v: Sort) => {
    setSort(v);
    AsyncStorage.setItem(SORT_KEY, v);
  };

  useFocusEffect(
    useCallback(() => {
      supabase
        .from("groups")
        .select("*, group_members(count)")
        .order("created_at", { ascending: false })
        .then(({ data }) => setGroups((data as any) ?? []));
      // Each group's puzzle in progress and how full it is.
      unread.refresh();
      supabase.rpc("my_group_activity").then(({ data }) => {
        const map: Record<string, string> = {};
        for (const r of (data as { group_id: string; last_activity: string }[]) ?? []) map[r.group_id] = r.last_activity;
        setActivity(map);
      });
      supabase.rpc("my_group_progress").then(({ data }) => {
        const map: Record<string, Progress> = {};
        for (const r of (data as Progress[]) ?? []) map[r.group_id] = r;
        setProgress(map);
      });
    }, []),
  );

  // Most recent activity first (default), or A to Z; then narrowed by the search.
  const shown = useMemo(() => {
    const last = (g: Row) => activity[g.id] ?? g.created_at;
    const sorted = [...groups].sort((a, b) =>
      sort === "az" ? a.name.localeCompare(b.name, undefined, { sensitivity: "base" }) : last(b).localeCompare(last(a)),
    );
    const q = query.trim().toLowerCase();
    return q ? sorted.filter((g) => g.name.toLowerCase().includes(q)) : sorted;
  }, [groups, activity, sort, query]);

  return (
    <Screen>
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
        <Heading>Your groups</Heading>
        <Pressable
          onPress={() => router.push("/new-group")}
          accessibilityRole="button"
          accessibilityLabel="New group"
          testID="new-group"
          hitSlop={8}
          style={{ width: 48, height: 48, borderRadius: 24, backgroundColor: t.accent, alignItems: "center", justifyContent: "center" }}
        >
          <Ionicons name="add" size={28} color={t.accentText} />
        </Pressable>
      </View>
      {groups.length === 0 && <Body muted>You're not in any groups yet. Tap + to make one with your friends.</Body>}
      {groups.length > 1 && (
        <View style={{ gap: 10 }}>
          <View
            style={{ flexDirection: "row", alignItems: "center", gap: 8, borderWidth: 1, borderColor: t.line, backgroundColor: t.card, borderRadius: 10, paddingHorizontal: 12 }}
          >
            <Ionicons name="search" size={18} color={t.muted} />
            <TextInput
              value={query}
              onChangeText={setQuery}
              placeholder="Search groups"
              placeholderTextColor={t.muted}
              accessibilityLabel="Search groups"
              autoCorrect={false}
              testID="group-search"
              style={{ flex: 1, color: t.text, fontSize: 16, paddingVertical: 10 }}
            />
            {query !== "" && (
              <Pressable onPress={() => setQuery("")} accessibilityLabel="Clear search" hitSlop={8} testID="group-search-clear">
                <Ionicons name="close-circle" size={18} color={t.muted} />
              </Pressable>
            )}
          </View>
          <Chips<Sort>
            options={[{ value: "recent", label: "Recent activity" }, { value: "az", label: "A–Z" }]}
            value={sort}
            onChange={chooseSort}
            testID="group-sort"
          />
        </View>
      )}
      {groups.length > 0 && shown.length === 0 && <Body muted>No groups match "{query.trim()}".</Body>}
      {shown.map((g) => (
        // The name opens the group; "Join" (a separate button, not inside it) opens its puzzle.
        <Card key={g.id}>
          <Pressable
            // Straight into the group's puzzle if one's going, else the group page to start one.
            onPress={() => router.push(progress[g.id] ? `/game/${progress[g.id].game_id}` : `/group/${g.id}`)}
            accessibilityRole="button"
            testID={`group-${g.id}`}
            style={{ gap: 4 }}
          >
            <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flexShrink: 1 }}>
                <Body style={{ fontWeight: "600" }}>{g.name}</Body>
                <Badge count={unread.counts[g.id] ?? 0} testID={`unread-${g.id}`} />
              </View>
              {g.owner_id === session?.user.id && <Body muted style={{ fontSize: 14 }}>Owner</Body>}
            </View>
            <Body muted style={{ fontSize: 14 }}>
              {g.group_members[0]?.count ?? 0} member{g.group_members[0]?.count === 1 ? "" : "s"}
              {activity[g.id] ? ` · active ${timeAgo(activity[g.id])}` : ""}
            </Body>
            {progress[g.id] && <ActivePuzzle p={progress[g.id]} color={levelColor(progress[g.id].level, t)} />}
          </Pressable>
        </Card>
      ))}
    </Screen>
  );
}

/** "just now", "5m ago", "3h ago", "2d ago", or a date. */
function timeAgo(iso: string) {
  const mins = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000));
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  if (mins < 60 * 24) return `${Math.round(mins / 60)}h ago`;
  if (mins < 60 * 24 * 14) return `${Math.round(mins / 1440)}d ago`;
  return `on ${new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric" })}`;
}

/** The group's puzzle in progress: how much is filled in (not how much is right). */
function ActivePuzzle({ p, color }: { p: Progress; color: string }) {
  const t = useTheme();
  const pct = p.squares ? Math.round((100 * p.filled) / p.squares) : 0;
  return (
    <View style={{ gap: 4, marginTop: 4 }} testID={`progress-${p.group_id}`}>
      <Text style={{ color: t.text, fontSize: 14 }}>
        <Text style={{ color, fontWeight: "700" }}>{LEVEL_NAME[p.level] ?? p.level}</Text> {p.size}×{p.size} in progress · {pct}% filled
      </Text>
      <View style={{ height: 6, borderRadius: 3, backgroundColor: t.line, overflow: "hidden" }}>
        <View style={{ width: `${pct}%`, height: 6, backgroundColor: color }} />
      </View>
    </View>
  );
}
