import { Text, View } from "react-native";
import { useTheme } from "../lib/theme";

/** A small count bubble (unread messages). Nothing when the count is 0. */
export function Badge({ count, testID, style }: { count: number; testID?: string; style?: object }) {
  const t = useTheme();
  if (!count) return null;
  return (
    <View
      testID={testID}
      accessibilityLabel={`${count} unread`}
      style={[{ minWidth: 18, height: 18, paddingHorizontal: 5, borderRadius: 9, backgroundColor: t.wrong, alignItems: "center", justifyContent: "center" }, style]}
    >
      <Text style={{ color: "#fff", fontSize: 11, fontWeight: "700" }}>{count > 99 ? "99+" : count}</Text>
    </View>
  );
}
