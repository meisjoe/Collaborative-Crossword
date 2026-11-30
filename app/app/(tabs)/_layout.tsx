import { Tabs } from "expo-router";
import Ionicons from "@expo/vector-icons/Ionicons";
import { useTheme } from "../../lib/theme";
import { useUnread } from "../../lib/unread";

export default function TabsLayout() {
  const t = useTheme();
  const { total } = useUnread();
  const icon = (name: keyof typeof Ionicons.glyphMap) => ({ color, size }: { color: unknown; size: number }) => (
    <Ionicons name={name} color={color as string} size={size} />
  );
  return (
    <Tabs
      screenOptions={{
        headerStyle: { backgroundColor: t.bg },
        headerTintColor: t.text,
        headerShadowVisible: false,
        tabBarActiveTintColor: t.accent,
        tabBarInactiveTintColor: t.muted,
        // The bottom menu (components/PhoneNav) or the wide-web sidebar replaces the tab bar, on every page.
        tabBarStyle: { display: "none" },
        sceneStyle: { backgroundColor: t.bg },
      }}
    >
      <Tabs.Screen name="index" options={{ title: "Play", tabBarIcon: icon("grid-outline") }} />
      <Tabs.Screen
        name="groups"
        options={{ title: "Groups", tabBarIcon: icon("people-outline"), tabBarBadge: total ? (total > 99 ? "99+" : total) : undefined, tabBarBadgeStyle: { backgroundColor: t.wrong, fontSize: 11 } }}
      />
      <Tabs.Screen name="leaders" options={{ title: "Leaders", tabBarIcon: icon("trophy-outline") }} />
      <Tabs.Screen name="friends" options={{ title: "Friends", tabBarIcon: icon("person-add-outline") }} />
      <Tabs.Screen name="me" options={{ title: "Me", tabBarIcon: icon("person-circle-outline") }} />
    </Tabs>
  );
}
