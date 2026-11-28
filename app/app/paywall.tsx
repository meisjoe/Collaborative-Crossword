import { useRouter } from "expo-router";
import { describeAllowance, useAllowance } from "../lib/play";
import { Body, Button, Card, Heading, Screen, Title } from "../components/ui";

// Placeholder until payments are connected (App Store / Google Play through
// RevenueCat, Stripe on the web). Prices here are examples to decide on.
export default function Paywall() {
  const router = useRouter();
  const { allowance } = useAllowance();
  const usedUp = allowance && !allowance.subscribed && allowance.free_used_today >= allowance.free_per_day && !allowance.credits;
  return (
    <Screen>
      <Title>{usedUp ? "That's today's free puzzles" : "Keep solving"}</Title>
      <Body>
        {usedUp
          ? "Your free puzzles come back tomorrow. Joining a friend's group puzzle is always free."
          : describeAllowance(allowance)}
      </Body>
      <Card>
        <Heading>Unlimited</Heading>
        <Body>Every puzzle, every size, as many as you like. Example: $2.99/month or $19.99/year.</Body>
        <Button title="Subscribe (coming soon)" onPress={() => {}} disabled />
      </Card>
      <Card>
        <Heading>Puzzle pack</Heading>
        <Body>10 extra puzzles to use whenever. Example: $1.99.</Body>
        <Button kind="secondary" title="Buy pack (coming soon)" onPress={() => {}} disabled />
      </Card>
      <Button kind="secondary" title="Not now" onPress={() => (router.canGoBack() ? router.back() : router.replace("/"))} />
    </Screen>
  );
}
