import { View } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { useAuth } from "../lib/auth";
import { useTheme } from "../lib/theme";
import { useRegions } from "../lib/leaderboard";
import { Body, Card, Heading, Screen } from "../components/ui";

// Your region is your device's time zone: nothing to pick, no location needed.
export default function RegionScreen() {
  const t = useTheme();
  const { profile } = useAuth();
  const regions = useRegions();
  const current = regions.find((r) => r.code === profile?.region);

  return (
    <Screen>
      <Card>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
          <Ionicons name="time-outline" size={24} color={t.accent} />
          <Body style={{ fontWeight: "700", fontSize: 18 }}>{current?.name ?? "Setting up..."}</Body>
        </View>
        <Body muted style={{ fontSize: 14 }}>Your device's time zone: {profile?.time_zone}</Body>
      </Card>
      <Heading>How regions work</Heading>
      <Body>
        Your region is your device's time zone. Everyone whose clock reads the same time all year is in the same region, so New York,
        Detroit and Toronto are all Eastern Time, while Arizona (no daylight saving) has its own.
      </Body>
      <Body>
        Each region's week ends Saturday at midnight on that clock. The top player in each region wins a free week of unlimited
        puzzles, one prize per person per month. If the top player already won this month, the prize goes to the next player.
      </Body>
      <Body muted style={{ fontSize: 14 }}>
        If you travel and your phone switches time zones, your region follows. Each week, all your points count in your home region:
        the one where you scored most of them, so a trip doesn't split your score. Your week ends when your home region's week ends;
        anything you score after that starts your new week, even if it's still Saturday where you are. Players tied for first all win
        the prize. No location access is needed.
      </Body>
    </Screen>
  );
}
