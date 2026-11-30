import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import { useRouter } from "expo-router";
import { useTheme } from "../lib/theme";
import { puzzlesByLevel, useOffline } from "../lib/offline";
import { levelColor } from "./PuzzlePicker";
import { Body, Button, Card, Heading } from "./ui";
import { gameTitle } from "../lib/title";

const LEVELS = [
  { key: "easy", label: "Easy" },
  { key: "medium", label: "Medium" },
  { key: "hard", label: "Hard" },
  { key: "expert", label: "Expert" },
] as const;

/** Online: how many puzzles are saved, and anything the last sync needs to say. */
export function OfflineStatus() {
  const t = useTheme();
  const off = useOffline();
  const n = off.store.puzzles.length;
  return (
    <>
      {off.store.notices.length > 0 && (
        <Card>
          {off.store.notices.map((m, i) => (
            <Body key={i} style={{ fontSize: 14 }}>
              {m}
            </Body>
          ))}
          <Button small kind="secondary" title="OK" onPress={off.dismissNotices} />
        </Card>
      )}
      {n > 0 && (
        <Text style={{ color: t.muted, fontSize: 13 }} testID="offline-count">
          {n} puzzle{n === 1 ? "" : "s"} saved for offline play
        </Text>
      )}
    </>
  );
}

/** Offline: saved games to continue and downloaded puzzles to start. */
export function OfflinePuzzles() {
  const t = useTheme();
  const router = useRouter();
  const off = useOffline();
  const [groupId, setGroupId] = useState<string | null>(null);
  const levels = puzzlesByLevel(off.store.puzzles);
  const saved = [
    ...Object.values(off.store.local).map((g) => ({ id: g.local_id, title: gameTitle(g.puzzle, g.started_at), group: g.group_id, started: g.started_at })),
    ...Object.values(off.store.games).map((g) => ({ id: g.game.id, title: gameTitle(g.puzzle, g.game.started_at), group: g.game.group_id, started: g.game.started_at })),
  ].sort((a, b) => b.started.localeCompare(a.started));
  const groupName = (id: string | null) => (id ? off.store.groups.find((g) => g.id === id)?.name ?? "your group" : null);

  function start(level: (typeof LEVELS)[number]["key"]) {
    const p = levels[level][0];
    if (!p) return;
    const id = off.start(p.id, groupId);
    if (id) router.push(`/game/${id}`);
  }

  return (
    <>
      <Card>
        <Heading>You're offline</Heading>
        <Body muted style={{ fontSize: 14 }}>
          Puzzles saved on this device still work. Your letters sync when you're back online, and points are worked out then:
          whoever finished a word first gets it.
        </Body>
        {off.store.groups.length > 0 && (
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
            {[{ id: null as string | null, name: "Solo" }, ...off.store.groups].map((g) => {
              const on = groupId === g.id;
              return (
                <Pressable
                  key={g.id ?? "solo"}
                  onPress={() => setGroupId(g.id)}
                  style={{ paddingVertical: 6, paddingHorizontal: 12, borderRadius: 16, borderWidth: 1, borderColor: on ? t.accent : t.line, backgroundColor: on ? t.selectedWord : "transparent" }}
                >
                  <Text style={{ color: t.text }}>{g.name}</Text>
                </Pressable>
              );
            })}
          </View>
        )}
        {LEVELS.map((l) => (
          <View key={l.key} style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
            <Text style={{ color: levelColor(l.key, t), fontWeight: "700", width: 80 }}>{l.label}</Text>
            <Text style={{ color: t.muted, flex: 1 }}>{levels[l.key].length} saved</Text>
            <Button small title="Start" disabled={!levels[l.key].length} onPress={() => start(l.key)} testID={`offline-start-${l.key}`} />
          </View>
        ))}
        {!off.store.puzzles.length && <Body muted>No puzzles saved yet. They download automatically while you're online.</Body>}
      </Card>
      {saved.length > 0 && <Heading>Saved games</Heading>}
      {saved.map((g) => (
        <Pressable key={g.id} onPress={() => router.push(`/game/${g.id}`)} accessibilityRole="button">
          <Card style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
            <View style={{ flex: 1, gap: 2 }}>
              <Body style={{ fontWeight: "600" }}>{g.title}</Body>
              <Body muted style={{ fontSize: 14 }}>{groupName(g.group) ? `With ${groupName(g.group)}` : "Solo"}</Body>
            </View>
            <Body style={{ color: t.accent, fontWeight: "600" }}>Continue</Body>
          </Card>
        </Pressable>
      ))}
    </>
  );
}
