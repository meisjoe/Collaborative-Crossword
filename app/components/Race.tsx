import { useCallback, useEffect, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { useFocusEffect, useRouter } from "expo-router";
import Ionicons from "@expo/vector-icons/Ionicons";
import { supabase } from "../lib/supabase";
import { useTheme } from "../lib/theme";
import { friendlyError } from "../lib/errors";
import { formatTime } from "../lib/puzzle";
import { Body, Button, Card, Chips, ErrorText, Heading } from "./ui";

export type Racer = {
  user_id: string;
  display_name: string;
  color: string | null;
  game_id: string | null;
  started_at: string | null;
  completed_at: string | null;
  secs: number | null;
  filled: number;
  revealed: boolean;
  place: number | null;
  is_me: boolean;
};
export type RaceStatus = {
  id: string;
  group_id: string;
  group_name: string;
  puzzle_id: string;
  level: string;
  created_at: string;
  closes_at: string;
  open: boolean;
  total: number;
  racers: Racer[];
};
type RaceRow = {
  id: string;
  level: string;
  created_at: string;
  open: boolean;
  started_by_name: string | null;
  racers: number;
  finished: number;
  my_game: string | null;
  my_done: boolean | null;
  winner_name: string | null;
};

const LEVEL: Record<string, string> = { easy: "Easy", medium: "Medium", hard: "Hard", expert: "Expert" };

/** A race's standings, refreshed every few seconds while on screen (and
 * straight away when `refresh` changes, e.g. when your own board is finished). */
export function useRace(raceId: string | null | undefined, refresh?: unknown) {
  const [race, setRace] = useState<RaceStatus | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    if (!raceId) return;
    let alive = true;
    const load = () =>
      supabase.rpc("race_status", { r: raceId }).then(({ data, error }) => {
        if (!alive) return;
        if (error) return setError(friendlyError(error));
        setRace(data as RaceStatus);
      });
    load();
    const timer = setInterval(load, 4000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [raceId, refresh]);
  return { race, error };
}

async function joinRace(raceId: string) {
  const { data, error } = await supabase.rpc("join_race", { r: raceId });
  if (error) throw new Error(friendlyError(error));
  return data.id as string;
}

/** Start a race, and the group's recent races. On the group page. */
export function RaceCard({ groupId }: { groupId: string }) {
  const t = useTheme();
  const router = useRouter();
  const [level, setLevel] = useState("medium");
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [races, setRaces] = useState<RaceRow[]>([]);
  useFocusEffect(
    useCallback(() => {
      const load = () => supabase.rpc("group_races", { g: groupId }).then(({ data }) => setRaces((data as RaceRow[]) ?? []));
      load();
      const timer = setInterval(load, 15000);
      return () => clearInterval(timer);
    }, [groupId]),
  );

  async function start() {
    setBusy("start");
    setError("");
    const { data, error } = await supabase.rpc("start_race", { g: groupId, want_difficulty: level });
    setBusy("");
    if (error) return setError(friendlyError(error));
    router.push(`/game/${data.id}`);
  }
  async function open(r: RaceRow) {
    if (r.my_game) return router.push(r.my_done ? `/race/${r.id}` : `/game/${r.my_game}`);
    setBusy(r.id);
    setError("");
    try {
      router.push(`/game/${await joinRace(r.id)}`);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy("");
    }
  }

  return (
    <Card>
      <Heading>Race each other</Heading>
      <Body muted style={{ fontSize: 14 }}>
        Everyone gets the same puzzle on their own board. See how far along everyone is; fastest finish wins. Starting uses one of your puzzles;
        everyone else joins free.
      </Body>
      <Chips
        options={["easy", "medium", "hard", "expert"].map((l) => ({ value: l, label: LEVEL[l] }))}
        value={level}
        onChange={setLevel}
      />
      <Button title="Start a race" busy={busy === "start"} onPress={start} testID="start-race" />
      <ErrorText>{error}</ErrorText>
      {races.map((r) => (
        <Pressable
          key={r.id}
          onPress={() => (r.open || r.my_game ? open(r) : router.push(`/race/${r.id}`))}
          accessibilityRole="button"
          testID={`race-${r.id}`}
          style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", gap: 10, paddingVertical: 8, borderTopWidth: 1, borderColor: t.line, opacity: pressed ? 0.7 : 1 })}
        >
          <Ionicons name={r.open ? "flag" : "trophy"} size={20} color={r.open ? t.accent : t.muted} />
          <View style={{ flex: 1 }}>
            <Text style={{ color: t.text, fontWeight: "600" }}>
              {LEVEL[r.level] ?? r.level} race{r.started_by_name ? ` · ${r.started_by_name}` : ""}
            </Text>
            <Text style={{ color: t.muted, fontSize: 13 }}>
              {r.racers} racing · {r.finished} finished{r.winner_name ? ` · ${r.winner_name} leads` : ""}
              {r.open ? "" : " · closed"}
            </Text>
          </View>
          <Text style={{ color: t.accent, fontWeight: "700" }}>
            {busy === r.id ? "…" : r.my_game ? (r.my_done ? "Results" : "Continue") : r.open ? "Join" : "Results"}
          </Text>
        </Pressable>
      ))}
    </Card>
  );
}

/** Progress bars for each racer. `compact` is the strip on the puzzle screen. */
export function RaceStandings({ race, compact, onPress }: { race: RaceStatus; compact?: boolean; onPress?: () => void }) {
  const t = useTheme();
  const racing = race.racers.filter((r) => r.game_id);
  if (compact) {
    return (
      <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel="Race standings" testID="race-strip" style={{ flexDirection: "row", gap: 6, alignItems: "center" }}>
        <Ionicons name="flag" size={16} color={t.accent} />
        {racing.map((r) => {
          const pct = r.completed_at ? 1 : Math.min(1, r.filled / Math.max(1, race.total));
          const color = r.color || t.accent;
          return (
            <View key={r.user_id} style={{ flex: 1, gap: 2, maxWidth: 120 }} testID={`race-strip-${r.user_id}`}>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 3 }}>
                <Text style={{ color: t.text, fontSize: 11, fontWeight: r.is_me ? "800" : "600" }} numberOfLines={1}>
                  {r.is_me ? "You" : r.display_name.split(" ")[0]}
                </Text>
                {r.place === 1 && <Ionicons name="trophy" size={11} color="#ca8a04" testID={`race-strip-winner-${r.user_id}`} />}
              </View>
              <View style={{ height: 5, borderRadius: 3, backgroundColor: t.line, overflow: "hidden" }}>
                <View style={{ width: `${pct * 100}%`, height: 5, backgroundColor: r.completed_at ? t.success : color }} />
              </View>
            </View>
          );
        })}
      </Pressable>
    );
  }
  return (
    <View style={{ gap: 10 }}>
      {race.racers.map((r) => {
        const pct = r.completed_at ? 1 : Math.min(1, r.filled / Math.max(1, race.total));
        return (
          <View key={r.user_id} style={{ gap: 4 }} testID={`racer-${r.user_id}`}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
              <Text style={{ color: t.muted, width: 28, fontWeight: "700" }}>{r.place ? `#${r.place}` : ""}</Text>
              <Text style={{ color: t.text, flex: 1, fontWeight: r.is_me ? "800" : "500" }} numberOfLines={1}>
                {r.display_name}
                {r.is_me ? " (you)" : ""}
              </Text>
              <Text style={{ color: r.completed_at ? t.success : t.muted, fontWeight: "700" }}>
                {r.completed_at ? `${formatTime(r.secs ?? 0)}${r.revealed ? " · revealed some" : ""}` : r.game_id ? `${Math.round(pct * 100)}%` : race.open ? "not started" : "didn't race"}
              </Text>
            </View>
            {r.game_id && (
              <View style={{ height: 8, marginLeft: 36, borderRadius: 4, backgroundColor: t.line, overflow: "hidden" }}>
                <View style={{ width: `${pct * 100}%`, height: 8, backgroundColor: r.completed_at ? t.success : r.color || t.accent }} />
              </View>
            )}
          </View>
        );
      })}
    </View>
  );
}

/** The whole race page body: standings and join/continue. */
export function RacePage({ raceId }: { raceId: string }) {
  const router = useRouter();
  const { race, error } = useRace(raceId);
  const [busy, setBusy] = useState(false);
  const [joinError, setJoinError] = useState("");
  if (!race) return <ErrorText>{error}</ErrorText>;
  const mine = race.racers.find((r) => r.is_me);
  async function go() {
    if (mine?.game_id) return router.push(`/game/${mine.game_id}`);
    setBusy(true);
    try {
      router.push(`/game/${await joinRace(raceId)}`);
    } catch (e) {
      setJoinError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Card>
      <Heading>
        {LEVEL[race.level] ?? race.level} race · {race.group_name}
      </Heading>
      <RaceStandings race={race} />
      {(mine?.game_id || race.open) && (
        <Button
          title={mine?.completed_at ? "See your puzzle" : mine?.game_id ? "Continue racing" : "Join the race"}
          busy={busy}
          onPress={go}
          testID="race-go"
        />
      )}
      <Body muted style={{ fontSize: 13 }}>
        {race.open ? "Open to join for a day after it starts. " : "This race is closed. "}Your clock starts when you open your board. Anyone who
        revealed squares ranks after everyone who didn't.
      </Body>
      <ErrorText>{joinError}</ErrorText>
    </Card>
  );
}
