import { Text, View } from "react-native";
import { useTheme } from "../lib/theme";
import { Body, Screen } from "./ui";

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
      <Body>This page is for admins only.</Body>
    </Screen>
  );
}
