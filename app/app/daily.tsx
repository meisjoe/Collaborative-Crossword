import { Stack } from "expo-router";
import { Body, Card, Heading, Screen } from "../components/ui";
import { DailyBoard, DailyCard } from "../components/Daily";

/** Today's daily puzzle and who's finished it fastest. */
export default function Daily() {
  return (
    <Screen>
      <Stack.Screen options={{ title: "Daily puzzle" }} />
      <DailyCard />
      <Card>
        <Heading>Today's leaderboard</Heading>
        <Body muted style={{ fontSize: 13 }}>
          Fastest first. Anyone who revealed squares comes after everyone who didn't. Days follow your own time zone, so the daily changes at
          your midnight.
        </Body>
        <DailyBoard />
      </Card>
    </Screen>
  );
}
