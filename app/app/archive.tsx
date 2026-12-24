import { useCallback, useState } from "react";
import { Text, View } from "react-native";
import { useFocusEffect, useRouter } from "expo-router";
import { supabase } from "../lib/supabase";
import { useTheme } from "../lib/theme";
import { friendlyError } from "../lib/errors";
import { formatTime } from "../lib/puzzle";
import { dailyTitle, puzzleName, startedLabel } from "../lib/title";
import { Body, Button, Card, Chips, ErrorText, Heading, Loading, Screen } from "../components/ui";
import { FavoriteStar } from "../components/Favorite";

type Row = {
  game_id: string;
  puzzle_id: string;
  title: string;
  size: number;
  level: string;
  difficulty_score: number | null;
  completed_at: string;
  secs: number;
  group_id: string | null;
  group_name: string | null;
  daily: string | null;
  race: boolean;
  replay: boolean;
  points: number;
  favorite: boolean;
};
type Filter = "all" | "favorites";
const PAGE = 30;

/** Me → Puzzle archive: everything you've finished, and your starred favorites. */
export default function Archive() {
  const t = useTheme();
  const router = useRouter();
  const [filter, setFilter] = useState<Filter>("all");
  const [rows, setRows] = useState<Row[] | null>(null);
  const [more, setMore] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState("");

  const load = useCallback(async (f: Filter, before?: string) => {
    const { data, error } = await supabase.rpc("my_archive", { only_favorites: f === "favorites", before: before ?? null, max_rows: PAGE });
    if (error) return setError(friendlyError(error));
    const got = (data ?? []) as Row[];
    setRows((r) => (before && r ? [...r, ...got] : got));
    setMore(got.length === PAGE);
  }, []);

  useFocusEffect(
    useCallback(() => {
      load(filter);
    }, [filter, load]),
  );

  async function playAgain(r: Row) {
    setBusy(r.game_id);
    setError("");
    const { data, error } = await supabase.rpc("replay_puzzle", { pz: r.puzzle_id });
    setBusy(null);
    if (error) return setError(friendlyError(error));
    router.push(`/game/${(data as { id: string }).id}`);
  }

  if (!rows) return error ? <Screen><ErrorText>{error}</ErrorText></Screen> : <Loading />;
  return (
    <Screen>
      <Card>
        <Heading>Puzzle archive</Heading>
        <Body muted style={{ fontSize: 14 }}>
          Every puzzle you've finished. Star the ones you liked. "Play again" starts a fresh copy just for you, free, without points.
        </Body>
        <Chips
          options={[
            { value: "all", label: "All" },
            { value: "favorites", label: "Favorites" },
          ]}
          value={filter}
          onChange={(f) => {
            setRows(null);
            setFilter(f);
          }}
          testID="archive-filter"
        />
      </Card>
      <ErrorText>{error}</ErrorText>
      {rows.length === 0 && (
        <Card>
          <Body muted testID="archive-empty">
            {filter === "favorites" ? "No favorites yet. Tap the star on a puzzle you enjoyed." : "Puzzles you finish will show up here."}
          </Body>
        </Card>
      )}
      {rows.map((r) => {
        const name = r.daily ? dailyTitle(r.daily) : puzzleName(r);
        const bits = [
          formatTime(r.secs),
          r.replay ? "Replay" : `${r.points} pt${r.points === 1 ? "" : "s"}`,
          r.race ? "Race" : null,
          r.group_name ? `with ${r.group_name}` : r.daily ? null : "Solo",
        ].filter(Boolean);
        return (
          <Card key={r.game_id}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }} testID={`archive-${r.game_id}`}>
              <View style={{ flex: 1, gap: 2 }}>
                <Text style={{ color: t.text, fontSize: 16, fontWeight: "700" }}>{name}</Text>
                <Text style={{ color: t.muted, fontSize: 13 }}>
                  {r.daily || name === puzzleName({ ...r, title: `${r.size}x${r.size} easy #1` }) ? "" : `${r.level[0].toUpperCase()}${r.level.slice(1)} ${r.size}×${r.size} · `}
                  Finished {startedLabel(r.completed_at)}
                </Text>
                <Text style={{ color: t.muted, fontSize: 13 }} testID={`archive-info-${r.game_id}`}>
                  {bits.join(" · ")}
                </Text>
              </View>
              <FavoriteStar
                puzzleId={r.puzzle_id}
                initial={r.favorite}
                testID={`archive-star-${r.game_id}`}
                onChange={(on) => {
                  setRows((rs) =>
                    (rs ?? [])
                      .map((x) => (x.puzzle_id === r.puzzle_id ? { ...x, favorite: on } : x))
                      .filter((x) => filter === "all" || x.favorite),
                  );
                }}
              />
            </View>
            <View style={{ flexDirection: "row", gap: 8, flexWrap: "wrap" }}>
              <Button small kind="secondary" title="See it" onPress={() => router.push(`/game/${r.game_id}`)} testID={`archive-open-${r.game_id}`} />
              <Button small kind="secondary" title="Watch" onPress={() => router.push(`/watch/${r.game_id}`)} testID={`archive-watch-${r.game_id}`} />
              <Button small title="Play again" busy={busy === r.game_id} onPress={() => playAgain(r)} testID={`archive-replay-${r.game_id}`} />
            </View>
          </Card>
        );
      })}
      {more && <Button kind="secondary" title="Show more" onPress={() => load(filter, rows[rows.length - 1].completed_at)} testID="archive-more" />}
    </Screen>
  );
}
