import { Stack } from "expo-router";
import { Body, Card, Heading, Screen } from "../components/ui";
import { PastWeeks, WeeklyCard } from "../components/Weekly";

/** This week's themed Sunday puzzle and the earlier ones. */
export default function Weekly() {
  return (
    <Screen>
      <Stack.Screen options={{ title: "Sunday puzzles" }} />
      <WeeklyCard />
      <Card>
        <Heading>Past Sunday puzzles</Heading>
        <Body muted style={{ fontSize: 13 }}>Every Sunday brings a new themed puzzle. Earlier ones stay here to play any time.</Body>
        <PastWeeks />
      </Card>
    </Screen>
  );
}
