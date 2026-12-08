import { Text, View } from "react-native";
import { useTheme } from "../lib/theme";
import { useRouter } from "expo-router";
import { Body, Button, Card, Heading, Loading, Screen } from "./ui";

export function Stat({ label, value, testID }: { label: string; value: number | string; testID?: string }) {
  const t = useTheme();
  return (
    <View style={{ minWidth: 130, flexGrow: 1, flexBasis: 130, padding: 10, borderRadius: 10, borderWidth: 1, borderColor: t.line, backgroundColor: t.bg }}>
      <Text style={{ color: t.text, fontSize: 22, fontWeight: "800" }} testID={testID}>{value}</Text>
      <Text style={{ color: t.muted, fontSize: 13 }}>{label}</Text>
    </View>
  );
}

export function NotAdmin() {
  return (
    <Screen>
      <Body>This page isn't open to your account.</Body>
    </Screen>
  );
}

export function AdminNeedsTwoFactor() {
  const router = useRouter();
  return (
    <Screen>
      <Card>
        <Heading>Turn on two-factor first</Heading>
        <Body>Staff tools can change clues, ban accounts and give away free access, so staff accounts need two-factor authentication.</Body>
        <Button title="Set up two-factor" onPress={() => router.push("/two-factor")} testID="admin-setup-two-factor" />
      </Card>
    </Screen>
  );
}

/** Shown instead of an admin page until access is confirmed. Null = go ahead. */
export function adminGate(access: "loading" | "no" | "needs-two-factor" | "ok") {
  if (access === "loading") return <Loading />;
  if (access === "no") return <NotAdmin />;
  if (access === "needs-two-factor") return <AdminNeedsTwoFactor />;
  return null;
}
