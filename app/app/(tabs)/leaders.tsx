import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import { useRouter } from "expo-router";
import Ionicons from "@expo/vector-icons/Ionicons";
import { useAuth } from "../../lib/auth";
import { useTheme } from "../../lib/theme";
import { timeUntil, useLeaderboard, useRegions, type Scope } from "../../lib/leaderboard";
import { Body, Button, Card, Chips, Heading, Screen } from "../../components/ui";

export default function Leaders() {
  const t = useTheme();
  const router = useRouter();
  const { profile } = useAuth();
  const regions = useRegions();
  const [scope, setScope] = useState<Scope>("global");
  const { rows, resetsAt, weekRegion, prize, winners, loading } = useLeaderboard(scope);
  const [showHow, setShowHow] = useState(false);

  const regionName = (code: string | null) => regions.find((r) => r.code === code)?.name ?? "";
  // This week's home region: where you've scored most of your points (else your time zone).
  const myRegion = weekRegion?.name ?? null;
  const myRegionShort = weekRegion?.short ?? null;
  const prizeActive = prize && new Date(prize.ends_at) > new Date();
  const myRegionWinners = winners.filter((w) => w.region === weekRegion?.code);
  const me = rows.find((r) => r.is_me);

  return (
    <Screen>
      {prizeActive && (
        <Card style={{ borderColor: t.gold, borderWidth: 2 }}>
          <View style={{ flexDirection: "row", gap: 10, alignItems: "center" }}>
            <Ionicons name="trophy" size={28} color={t.gold} />
            <View style={{ flex: 1 }}>
              <Body style={{ fontWeight: "700" }}>You won the {regionName(prize!.region)} region last week!</Body>
              <Body muted style={{ fontSize: 14 }}>
                Unlimited puzzles until {new Date(prize!.ends_at).toLocaleDateString(undefined, { weekday: "long", month: "short", day: "numeric" })}.
              </Body>
            </View>
          </View>
        </Card>
      )}

      <View style={{ gap: 4 }}>
        <Text style={{ color: t.text, fontSize: 22, fontWeight: "700" }}>This week</Text>
        <Body muted style={{ fontSize: 14 }}>
          Resets Saturday at midnight {weekRegion ? `${weekRegion.short} time` : "your time"} · {timeUntil(resetsAt)} left
        </Body>
      </View>

      <Chips
        options={[
          { value: "global", label: "Global" },
          { value: "region", label: myRegionShort ?? "Region" },
          { value: "friends", label: "Friends" },
        ]}
        value={scope}
        onChange={setScope}
      />

      {scope === "region" && !weekRegion ? (
        <Card>
          <Body>
            Your region comes from your device's time zone and will appear here shortly.
          </Body>
        </Card>
      ) : (
        <Card style={{ padding: 0, gap: 0, overflow: "hidden" }}>
          {rows.length === 0 && !loading && <Body muted style={{ padding: 14 }}>No points yet this week. Solve a puzzle to get on the board!</Body>}
          {rows.map((r, i) => (
            <View
              key={r.user_id}
              testID={r.is_me ? "my-row" : undefined}
              style={{
                flexDirection: "row",
                alignItems: "center",
                gap: 12,
                paddingVertical: 10,
                paddingHorizontal: 14,
                backgroundColor: r.is_me ? t.selectedWord : "transparent",
                borderTopWidth: i ? 1 : 0,
                borderTopColor: t.line,
              }}
            >
              <Text style={{ width: 34, color: r.rank <= 3 ? t.gold : t.muted, fontWeight: "700", fontSize: 16, fontVariant: ["tabular-nums"] }}>
                {r.points > 0 ? r.rank : "–"}
              </Text>
              <View style={{ flex: 1 }}>
                <Text style={{ color: t.text, fontWeight: r.is_me ? "700" : "500", fontSize: 16 }}>
                  {r.display_name}
                  {r.is_me ? " (you)" : ""}
                </Text>
                {scope !== "region" && r.region && <Text style={{ color: t.muted, fontSize: 13 }}>{regionName(r.region)}</Text>}
              </View>
              <Text style={{ color: t.text, fontWeight: "700", fontSize: 16, fontVariant: ["tabular-nums"] }}>{r.points}</Text>
            </View>
          ))}
        </Card>
      )}
      {me && me.points > 0 && <Body muted style={{ fontSize: 14 }}>You have {me.points} points this week.</Body>}

      {weekRegion ? (
        <Card>
          <Heading>Weekly prize · {myRegionShort}</Heading>
          <Body>
            The top player in the {myRegion} region this week wins a free week of unlimited puzzles, starting right after Saturday
            midnight {myRegionShort} time.
            Players tied for first all win. One prize per person per month: if the top player already won this month, it goes to the
            next player.
          </Body>
          <Body muted style={{ fontSize: 14 }}>
            Your region this week is where you've scored most of your points, so all of them count there even if you travel. Your
            week ends when that region's does.
          </Body>
          {myRegionWinners.length > 0 && (
            <Body muted style={{ fontSize: 14 }} >
              Last week's {myRegionWinners.length > 1 ? "winners" : "winner"}:{" "}
              {myRegionWinners.map((w) => `${w.display_name} (${w.points} points)`).join(", ")}
            </Body>
          )}
        </Card>
      ) : null}

      <Pressable onPress={() => setShowHow((v) => !v)} accessibilityRole="button">
        <Heading>{showHow ? "▾" : "▸"} How points work</Heading>
      </Pressable>
      {showHow && (
        <Card>
          <Body>Each word you solve scores its number of letters, times bonuses for how rare the word is and how tricky its clue is:</Body>
          <Body muted style={{ fontSize: 14 }}>
            Rarity: very common ×1 · common ×1.25 · less common ×1.5 · rare ×2{"\n"}
            Clue: direct ×1 · takes some thought ×1.5 · tricky ×2
          </Body>
          <Body>In group puzzles, a word's points go to whoever typed most of its letters (ties go to whoever finished it). Revealed words don't score, and you can't score the same puzzle twice.</Body>
          <Body>
            Points stay hidden while you solve, so they can't give answers away. They're added when the puzzle is finished, or when your
            week ends if it isn't.
          </Body>
        </Card>
      )}
    </Screen>
  );
}
