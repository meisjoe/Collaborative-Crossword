import { Pressable } from "react-native";
import { useRouter } from "expo-router";
import Ionicons from "@expo/vector-icons/Ionicons";

/** Opens a group's settings: members, your letter color, invite link, name. */
export function SettingsCog({ groupId, color }: { groupId: string; color: string }) {
  const router = useRouter();
  return (
    <Pressable
      onPress={() => router.push(`/group/${groupId}/settings`)}
      style={{ paddingHorizontal: 10 }}
      hitSlop={8}
      accessibilityRole="button"
      accessibilityLabel="Group settings"
      testID="group-settings"
    >
      <Ionicons name="settings-outline" size={22} color={color} />
    </Pressable>
  );
}
