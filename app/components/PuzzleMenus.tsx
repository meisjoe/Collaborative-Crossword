// The two header buttons on a puzzle (phones and narrow windows, where there's
// no bottom menu in a puzzle):
//  - top left, the menu: the five main pages, as in the bottom menu;
//  - top right, the group button: this group's page and settings, and your
//    other groups to switch to.
import { useState, type ReactNode } from "react";
import { Modal, Platform, Pressable, ScrollView, Text, View } from "react-native";
import { useRouter } from "expo-router";
import Ionicons from "@expo/vector-icons/Ionicons";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { supabase } from "../lib/supabase";
import { useTheme } from "../lib/theme";
import { useUnread } from "../lib/unread";
import { Badge } from "./Badge";
import { ITEMS } from "./PhoneNav";

const HEADER = 56;

/** A dropdown panel under the header, on the left or right; tap outside to close. */
function Dropdown({ side, onClose, testID, children }: { side: "left" | "right"; onClose: () => void; testID: string; children: ReactNode }) {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  return (
    <Modal visible transparent animationType={Platform.OS === "web" ? "none" : "fade"} onRequestClose={onClose}>
      <Pressable style={{ flex: 1, backgroundColor: "#0003" }} onPress={onClose} accessibilityLabel="Close" testID={`${testID}-backdrop`}>
        <Pressable
          // Taps inside the panel don't close it (only its items do).
          onPress={() => {}}
          testID={testID}
          style={{
            position: "absolute",
            top: insets.top + HEADER - 4,
            [side]: 8,
            minWidth: 220,
            maxWidth: 300,
            maxHeight: "75%",
            backgroundColor: t.card,
            borderRadius: 12,
            borderWidth: 1,
            borderColor: t.line,
            paddingVertical: 6,
            shadowColor: "#000",
            shadowOpacity: 0.18,
            shadowRadius: 12,
            elevation: 12,
          }}
        >
          <ScrollView>{children}</ScrollView>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

function Item({ icon, label, onPress, count, testID, bold }: { icon: keyof typeof Ionicons.glyphMap; label: string; onPress: () => void; count?: number; testID: string; bold?: boolean }) {
  const t = useTheme();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      testID={testID}
      style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 11, paddingHorizontal: 14, backgroundColor: pressed ? t.line : "transparent" })}
    >
      <Ionicons name={icon} size={20} color={t.muted} />
      <Text numberOfLines={1} style={{ color: t.text, fontSize: 16, fontWeight: bold ? "700" : "500", flexShrink: 1 }}>
        {label}
      </Text>
      <View style={{ flex: 1 }} />
      <Badge count={count ?? 0} />
    </Pressable>
  );
}

function SectionLabel({ children }: { children: string }) {
  const t = useTheme();
  return <Text style={{ color: t.muted, fontSize: 12, fontWeight: "700", textTransform: "uppercase", paddingHorizontal: 14, paddingTop: 10, paddingBottom: 4 }}>{children}</Text>;
}

function Divider() {
  const t = useTheme();
  return <View style={{ height: 1, backgroundColor: t.line, marginVertical: 6 }} />;
}

/** Top left: the main pages. A dot shows when another group's chat or a friend request is waiting. */
export function MainMenuButton({ currentGroup }: { currentGroup: string | null }) {
  const t = useTheme();
  const router = useRouter();
  const { total, counts, requests } = useUnread();
  const [open, setOpen] = useState(false);
  const elsewhere = total - (currentGroup ? counts[currentGroup] ?? 0 : 0);
  const go = (href: string) => {
    setOpen(false);
    router.navigate(href as never);
  };
  return (
    <>
      <Pressable onPress={() => setOpen(true)} accessibilityRole="button" accessibilityLabel="Menu" testID="game-menu" hitSlop={8} style={{ paddingHorizontal: 8 }}>
        <Ionicons name="menu" size={26} color={t.text} />
        {elsewhere + requests > 0 && (
          <View testID="game-menu-dot" style={{ position: "absolute", top: 0, right: 4, width: 9, height: 9, borderRadius: 5, backgroundColor: t.wrong }} />
        )}
      </Pressable>
      {open && (
        <Dropdown side="left" onClose={() => setOpen(false)} testID="game-menu-panel">
          {ITEMS.map((it) => (
            <Item
              key={it.href}
              icon={it.icon}
              label={it.label}
              count={it.label === "Groups" ? elsewhere : it.label === "Friends" ? requests : 0}
              onPress={() => go(it.href)}
              testID={`game-menu-${it.label.toLowerCase()}`}
            />
          ))}
        </Dropdown>
      )}
    </>
  );
}

type GroupRow = { id: string; name: string };

/**
 * Top right: this group's page and settings, and your other groups. Picking
 * another group goes straight into its puzzle if one's going, else its page.
 */
export function GroupButton({ groupId, groupName }: { groupId: string | null; groupName: string | null }) {
  const t = useTheme();
  const router = useRouter();
  const { counts } = useUnread();
  const [open, setOpen] = useState(false);
  const [groups, setGroups] = useState<GroupRow[] | null>(null);
  const [active, setActive] = useState<Record<string, string>>({});
  const others = (groups ?? []).filter((g) => g.id !== groupId);
  // Unread chat in your other groups (known before the list loads).
  const othersUnread = Object.entries(counts).reduce((n, [id, c]) => n + (id === groupId ? 0 : c), 0);

  const show = () => {
    setOpen(true);
    supabase
      .from("groups")
      .select("id, name")
      .order("created_at", { ascending: false })
      .then(({ data }) => setGroups((data as GroupRow[]) ?? []));
    supabase.rpc("my_group_progress").then(({ data }) => {
      const map: Record<string, string> = {};
      for (const r of (data as { group_id: string; game_id: string }[]) ?? []) map[r.group_id] = r.game_id;
      setActive(map);
    });
  };
  const go = (href: string, push = false) => {
    setOpen(false);
    if (push) router.push(href as never);
    else router.navigate(href as never);
  };

  return (
    <>
      <Pressable onPress={show} accessibilityRole="button" accessibilityLabel="Groups" testID="game-groups" hitSlop={8} style={{ paddingHorizontal: 8 }}>
        <Ionicons name="people-outline" size={24} color={t.text} />
        {othersUnread > 0 && (
          <View testID="game-groups-dot" style={{ position: "absolute", top: 0, right: 4, width: 9, height: 9, borderRadius: 5, backgroundColor: t.wrong }} />
        )}
      </Pressable>
      {open && (
        <Dropdown side="right" onClose={() => setOpen(false)} testID="game-groups-panel">
          {groupId && (
            <>
              <SectionLabel>{groupName ?? "This group"}</SectionLabel>
              <Item icon="home-outline" label="Group page" onPress={() => go(`/group/${groupId}`)} testID="game-groups-page" />
              <Item icon="settings-outline" label="Group settings" onPress={() => go(`/group/${groupId}/settings`, true)} testID="group-settings" />
              <Divider />
            </>
          )}
          <SectionLabel>{groupId ? "Switch group" : "Your groups"}</SectionLabel>
          {groups === null ? (
            <Text style={{ color: t.muted, paddingHorizontal: 14, paddingVertical: 8 }}>Loading…</Text>
          ) : others.length === 0 ? (
            <Text style={{ color: t.muted, paddingHorizontal: 14, paddingVertical: 8 }}>{groupId ? "No other groups yet." : "No groups yet."}</Text>
          ) : (
            others.map((g) => (
              <Item
                key={g.id}
                icon={active[g.id] ? "grid-outline" : "people-outline"}
                label={g.name}
                count={counts[g.id] ?? 0}
                onPress={() => go(active[g.id] ? `/game/${active[g.id]}` : `/group/${g.id}`)}
                testID={`game-groups-${g.id}`}
              />
            ))
          )}
          <Divider />
          <Item icon="list-outline" label="All groups" onPress={() => go("/groups")} testID="game-groups-all" />
          <Item icon="add" label="New group" onPress={() => go("/new-group", true)} testID="game-groups-new" />
        </Dropdown>
      )}
    </>
  );
}
