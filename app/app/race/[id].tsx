import { Stack, useLocalSearchParams } from "expo-router";
import { Screen } from "../../components/ui";
import { RacePage } from "../../components/Race";

/** A group race: everyone's progress and finishing times. */
export default function Race() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return (
    <Screen>
      <Stack.Screen options={{ title: "Race" }} />
      <RacePage raceId={id} />
    </Screen>
  );
}
