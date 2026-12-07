import { Pressable, Text, View } from "react-native";
import { usePathname, useRouter } from "expo-router";
import Ionicons from "@expo/vector-icons/Ionicons";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useTheme } from "../lib/theme";
import { useUnread } from "../lib/unread";

/** Height of the bar itself, not counting the phone's home-indicator space under it. */
export const PHONE_NAV = 52;
/** A puzzle has no bottom menu (room for the grid and keyboard); its back arrow goes to the group, which has it. */
export const hidesNav = (path: string) => path.startsWith("/game/");

export const ITEMS: {
  label: string;
  href: string;
  icon: keyof typeof Ionicons.glyphMap;
  match: (p: string) => boolean;
}[] = [
  {
    label: "Play",
    href: "/",
    icon: "grid-outline",
    match: (p) => p === "/" || p.startsWith("/game"),
  },
  {
    label: "Groups",
    href: "/groups",
    icon: "people-outline",
    match: (p) =>
      p.startsWith("/groups") || p.startsWith("/group/") || p === "/new-group",
  },
  {
    label: "Leaders",
    href: "/leaders",
    icon: "trophy-outline",
    match: (p) => p.startsWith("/leaders") || p === "/region",
  },
  {
    label: "Friends",
    href: "/friends",
    icon: "person-add-outline",
    match: (p) => p.startsWith("/friends") || p.startsWith("/f/"),
  },
  {
    label: "Me",
    href: "/me",
    icon: "person-circle-outline",
    match: (p) =>
      p.startsWith("/me") ||
      p === "/account" ||
      p === "/two-factor" ||
      p === "/notifications" ||
      p.startsWith("/support") ||
      p.startsWith("/admin"),
  },
];

/**
 * Phones and narrow windows: the bottom menu, on every page (puzzles and group
 * pages too, not only the five main ones), so any page is one tap away.
 * Puzzles leave it out: their back arrow goes to the group page, which has it.
 */
export function PhoneNav() {
  const t = useTheme();
  const router = useRouter();
  const path = usePathname();
  const { total, requests } = useUnread();
  const badge = (label: string) => (label === "Groups" ? total : label === "Friends" ? requests : 0);
  const insets = useSafeAreaInsets();
  if (hidesNav(path)) return null;
  return (
    <View
      style={{
        backgroundColor: t.card,
        borderTopWidth: 1,
        borderTopColor: t.line,
        paddingBottom: insets.bottom,
      }}
      testID="phone-nav"
    >
      <View style={{ flexDirection: "row" }} accessibilityRole="tablist">
        {ITEMS.map((item) => {
          const active = item.match(path);
          const color = active ? t.accent : t.muted;
          return (
            <Pressable
              key={item.href}
              onPress={() => {
                if (path !== item.href) router.navigate(item.href as never);
              }}
              accessibilityRole="tab"
              accessibilityState={{ selected: active }}
              accessibilityLabel={item.label}
              testID={`nav-${item.label.toLowerCase()}`}
              style={{
                flex: 1,
                height: PHONE_NAV,
                alignItems: "center",
                justifyContent: "center",
                gap: 2,
              }}
            >
              <View>
                <Ionicons name={item.icon} size={22} color={color} />
                {badge(item.label) > 0 && (
                  <View
                    testID={`nav-badge-${item.label.toLowerCase()}`}
                    style={{
                      position: "absolute",
                      top: -4,
                      right: -12,
                      minWidth: 18,
                      height: 18,
                      borderRadius: 9,
                      paddingHorizontal: 4,
                      backgroundColor: t.wrong,
                      alignItems: "center",
                      justifyContent: "center",
                    }}
                  >
                    <Text
                      style={{ color: "#fff", fontSize: 11, fontWeight: "700" }}
                    >
                      {badge(item.label) > 99 ? "99+" : badge(item.label)}
                    </Text>
                  </View>
                )}
              </View>
              <Text
                style={{
                  color,
                  fontSize: 11,
                  fontWeight: active ? "700" : "500",
                }}
              >
                {item.label}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}
