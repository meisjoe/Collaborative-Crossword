// Wide web layout: a top bar (app name, main links, account menu) and a left
// sidebar (your solo puzzle in progress, then your groups). See lib/shell.ts.
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import { usePathname, useRouter } from "expo-router";
import Ionicons from "@expo/vector-icons/Ionicons";
import { supabase } from "../lib/supabase";
import { useAuth } from "../lib/auth";
import { useAppearance, useTheme, type Appearance } from "../lib/theme";
import { useUnread } from "../lib/unread";
import { useStaffRole } from "../lib/admin";
import { useSignOutHere } from "../lib/signout";
import { SIDEBAR, TOPBAR } from "../lib/shell";
import { gameTitle } from "../lib/title";
import { levelColor } from "./PuzzlePicker";
import { Badge } from "./Badge";
import { Chips } from "./ui";

/** Go to a page, unless it's already open: pushing the same page again stacks a second copy of it. */
function goTo(router: ReturnType<typeof useRouter>, path: string, href: string) {
  if (href.split("?")[0] === path) return;
  router.push(href as never);
}

type GroupRow = { id: string; name: string };
type Progress = { group_id: string; game_id: string; level: string; filled: number; squares: number };
type SoloGame = { id: string; started_at: string; puzzles: { title: string; size: number; difficulty_score: number | null } | null };

export function WebShell({ children }: { children: ReactNode }) {
  const t = useTheme();
  return (
    <View style={{ flex: 1, backgroundColor: t.bg }}>
      <TopBar />
      <View style={{ flex: 1, flexDirection: "row" }}>
        <Sidebar />
        <View style={{ flex: 1 }}>{children}</View>
      </View>
    </View>
  );
}

// ---------------------------------------------------------------- top bar

function TopBar() {
  const t = useTheme();
  const router = useRouter();
  const path = usePathname();
  const { requests } = useUnread();
  const links: { label: string; href: string; active: boolean }[] = [
    { label: "Play", href: "/", active: path === "/" },
    { label: "Leaders", href: "/leaders", active: path.startsWith("/leaders") },
    { label: "Friends", href: "/friends", active: path.startsWith("/friends") },
  ];
  return (
    <View
      style={{ height: TOPBAR, flexDirection: "row", alignItems: "center", gap: 24, paddingHorizontal: 20, borderBottomWidth: 1, borderColor: t.line, backgroundColor: t.card, zIndex: 10 }}
    >
      <Pressable onPress={() => goTo(router, path, "/")} accessibilityRole="link">
        <Text style={{ color: t.text, fontSize: 20, fontWeight: "800" }}>Crossword</Text>
      </Pressable>
      <View style={{ flexDirection: "row", gap: 4, flex: 1 }}>
        {links.map((l) => (
          <Pressable
            key={l.href}
            onPress={() => goTo(router, path, l.href)}
            accessibilityRole="link"
            testID={`nav-${l.label.toLowerCase()}`}
            style={{ flexDirection: "row", alignItems: "center", gap: 6, paddingVertical: 8, paddingHorizontal: 12, borderRadius: 8, backgroundColor: l.active ? t.selectedWord : "transparent" }}
          >
            <Text style={{ color: l.active ? t.text : t.muted, fontWeight: "600" }}>{l.label}</Text>
            {l.label === "Friends" && <Badge count={requests} testID="friends-badge" />}
          </Pressable>
        ))}
      </View>
      <AccountMenu />
    </View>
  );
}

function AccountMenu() {
  const t = useTheme();
  const router = useRouter();
  const path = usePathname();
  const { profile, session } = useAuth();
  const staffRole = useStaffRole();
  const { preference, setPreference } = useAppearance();
  const signOut = useSignOutHere();
  const [open, setOpen] = useState(false);
  const name = profile?.display_name ?? "";
  const initials = name.split(/\s+/).map((w) => w[0]).join("").slice(0, 2).toUpperCase() || "?";
  const go = (href: string) => {
    setOpen(false);
    goTo(router, path, href);
  };

  const item = (icon: keyof typeof Ionicons.glyphMap, label: string, onPress: () => void, testID: string) => (
    <Pressable key={label} onPress={onPress} testID={testID} style={({ hovered }: any) => ({ flexDirection: "row", alignItems: "center", gap: 10, paddingVertical: 9, paddingHorizontal: 14, backgroundColor: hovered ? t.selectedWord : "transparent" })}>
      <Ionicons name={icon} size={18} color={t.muted} />
      <Text style={{ color: t.text, fontSize: 15 }}>{label}</Text>
    </Pressable>
  );

  return (
    <View>
      <Pressable
        onPress={() => setOpen((v) => !v)}
        accessibilityRole="button"
        accessibilityLabel="Account and settings"
        testID="account-menu"
        style={{ flexDirection: "row", alignItems: "center", gap: 8, paddingVertical: 4, paddingHorizontal: 6, borderRadius: 20 }}
      >
        <Text style={{ color: t.text, fontWeight: "600" }}>{name}</Text>
        <View style={{ width: 32, height: 32, borderRadius: 16, backgroundColor: t.accent, alignItems: "center", justifyContent: "center" }}>
          <Text style={{ color: t.accentText, fontWeight: "700" }}>{initials}</Text>
        </View>
        <Ionicons name={open ? "chevron-up" : "chevron-down"} size={16} color={t.muted} />
      </Pressable>
      {open && (
        <>
          {/* Clicking anywhere else closes the menu. */}
          <Pressable onPress={() => setOpen(false)} style={{ position: "fixed" as never, top: 0, left: 0, right: 0, bottom: 0 }} accessibilityLabel="Close menu" />
          <View
            testID="account-menu-panel"
            style={{ position: "absolute", top: 44, right: 0, width: 280, backgroundColor: t.card, borderWidth: 1, borderColor: t.line, borderRadius: 12, paddingVertical: 6, shadowColor: "#000", shadowOpacity: 0.15, shadowRadius: 16, shadowOffset: { width: 0, height: 6 } }}
          >
            <View style={{ paddingHorizontal: 14, paddingVertical: 8, gap: 2 }}>
              <Text style={{ color: t.text, fontWeight: "700", fontSize: 15 }}>{name}</Text>
              <Text style={{ color: t.muted, fontSize: 13 }}>{session?.user.email}</Text>
            </View>
            <View style={{ height: 1, backgroundColor: t.line, marginVertical: 4 }} />
            {item("person-circle-outline", "Account & settings", () => go("/me"), "menu-account")}
            {item("notifications-outline", "Notifications", () => go("/notifications"), "menu-notifications")}
            {item("help-circle-outline", "Help & support", () => go("/support"), "menu-support")}
            {staffRole && item("shield-checkmark-outline", staffRole === "admin" ? "Admin" : "Staff tools", () => go("/admin"), "menu-admin")}
            <View style={{ paddingHorizontal: 14, paddingVertical: 8, gap: 6 }}>
              <Text style={{ color: t.muted, fontSize: 13 }}>Appearance</Text>
              <Chips<Appearance>
                options={[
                  { value: "system", label: "System" },
                  { value: "light", label: "Light" },
                  { value: "dark", label: "Dark" },
                ]}
                value={preference}
                onChange={setPreference}
              />
            </View>
            <View style={{ height: 1, backgroundColor: t.line, marginVertical: 4 }} />
            {item("log-out-outline", "Sign out", () => {
              setOpen(false);
              signOut();
            }, "menu-sign-out")}
          </View>
        </>
      )}
    </View>
  );
}

// ---------------------------------------------------------------- sidebar

function Sidebar() {
  const t = useTheme();
  const router = useRouter();
  const path = usePathname();
  const { session } = useAuth();
  const unread = useUnread();
  const [groups, setGroups] = useState<GroupRow[]>([]);
  const [progress, setProgress] = useState<Record<string, Progress>>({});
  const [solo, setSolo] = useState<SoloGame | null>(null);
  const [hover, setHover] = useState<string | null>(null);
  const last = useRef(0);

  const load = useCallback(async () => {
    if (!session) return;
    last.current = Date.now();
    const [{ data: g }, { data: p }, { data: s }, { data: a }] = await Promise.all([
      supabase.from("groups").select("id, name").order("name"),
      supabase.rpc("my_group_progress"),
      supabase
        .from("games")
        .select("id, started_at, puzzles(title, size, difficulty_score)")
        .is("group_id", null)
        .is("completed_at", null)
        .eq("started_by", session.user.id)
        .order("started_at", { ascending: false })
        .limit(1),
      supabase.rpc("my_group_activity"),
    ]);
    // Same order as the Groups tab's default: most recent activity first.
    const lastAt: Record<string, string> = {};
    for (const r of (a as { group_id: string; last_activity: string }[]) ?? []) lastAt[r.group_id] = r.last_activity;
    if (g) setGroups([...g].sort((x, y) => (lastAt[y.id] ?? "").localeCompare(lastAt[x.id] ?? "")));
    const map: Record<string, Progress> = {};
    for (const r of (p as Progress[]) ?? []) map[r.group_id] = r;
    setProgress(map);
    setSolo(((s as unknown as SoloGame[]) ?? [])[0] ?? null);
  }, [session]);

  // Refresh when moving between screens (a puzzle started or finished, a
  // group made or left), at most every few seconds.
  useEffect(() => {
    if (Date.now() - last.current > 3000) load();
  }, [path, load]);

  const row = (key: string, active: boolean, onPress: () => void, children: ReactNode, testID?: string, groupId?: string) => (
    // The cog is a sibling of the row, not inside it (a button can't hold a button).
    <View key={key} style={{ position: "relative" }}>
      <Pressable
        onPress={onPress}
        testID={testID}
        onHoverIn={() => setHover(key)}
        onHoverOut={() => setHover((h) => (h === key ? null : h))}
        style={({ hovered }: any) => ({ paddingVertical: 9, paddingLeft: 12, paddingRight: groupId ? 36 : 12, borderRadius: 10, gap: 4, backgroundColor: active ? t.selectedWord : hovered ? t.bg : "transparent" })}
      >
        {children}
      </Pressable>
      {/* Group settings: on the group you're in, and on any group you point at. */}
      {groupId && (active || hover === key) && (
        <Pressable
          onPress={() => goTo(router, path, `/group/${groupId}/settings`)}
          onHoverIn={() => setHover(key)}
          accessibilityRole="button"
          accessibilityLabel="Group settings"
          testID={`sidebar-settings-${groupId}`}
          hitSlop={6}
          style={({ hovered }: any) => ({ position: "absolute", top: 6, right: 6, padding: 4, borderRadius: 6, backgroundColor: hovered ? t.line : "transparent" })}
        >
          <Ionicons name="settings-outline" size={17} color={t.muted} />
        </Pressable>
      )}
    </View>
  );

  return (
    <View style={{ width: SIDEBAR, borderRightWidth: 1, borderColor: t.line, backgroundColor: t.card }} testID="sidebar">
      <ScrollView contentContainerStyle={{ padding: 12, gap: 4 }}>
        <Text style={{ color: t.muted, fontSize: 12, fontWeight: "700", letterSpacing: 0.8, paddingHorizontal: 12, paddingTop: 4 }}>SOLO</Text>
        {solo
          ? row(
              "solo",
              path === `/game/${solo.id}`,
              () => goTo(router, path, `/game/${solo.id}`),
              <>
                <Text style={{ color: t.text, fontWeight: "600" }} numberOfLines={1}>
                  Continue your puzzle
                </Text>
                <Text style={{ color: t.muted, fontSize: 13 }} numberOfLines={1}>
                  {gameTitle(solo.puzzles, solo.started_at)}
                </Text>
              </>,
              "sidebar-solo",
            )
          : row(
              "solo-new",
              path === "/",
              () => goTo(router, path, "/"),
              <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                <Ionicons name="add-circle-outline" size={18} color={t.accent} />
                <Text style={{ color: t.text, fontWeight: "600" }}>New solo puzzle</Text>
              </View>,
              "sidebar-solo-new",
            )}
        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 12, paddingTop: 16 }}>
          <Text style={{ color: t.muted, fontSize: 12, fontWeight: "700", letterSpacing: 0.8 }}>GROUPS</Text>
          <Pressable onPress={() => goTo(router, path, "/new-group")} accessibilityLabel="New group" testID="sidebar-new-group" hitSlop={8}>
            <Ionicons name="add" size={20} color={t.muted} />
          </Pressable>
        </View>
        {groups.length === 0 && <Text style={{ color: t.muted, fontSize: 13, paddingHorizontal: 12 }}>No groups yet. Make one with friends.</Text>}
        {groups.map((g) => {
          const pr = progress[g.id];
          const pct = pr && pr.squares ? Math.round((100 * pr.filled) / pr.squares) : 0;
          return row(
            g.id,
            path === `/group/${g.id}` || path === `/group/${g.id}/settings` || (!!pr && path === `/game/${pr.game_id}`), // the group, its settings or its puzzle
            () => goTo(router, path, pr ? `/game/${pr.game_id}` : `/group/${g.id}`), // straight into its puzzle, if one's going
            <>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                <Text style={{ color: t.text, fontWeight: "600", flexShrink: 1 }} numberOfLines={1}>
                  {g.name}
                </Text>
                <Badge count={unread.counts[g.id] ?? 0} />
              </View>
              {pr && (
                <View style={{ gap: 3 }}>
                  <Text style={{ color: t.muted, fontSize: 12 }}>{pct}% filled</Text>
                  <View style={{ height: 4, borderRadius: 2, backgroundColor: t.line, overflow: "hidden" }}>
                    <View style={{ width: `${pct}%`, height: 4, backgroundColor: levelColor(pr.level, t) }} />
                  </View>
                </View>
              )}
            </>,
            `sidebar-group-${g.id}`,
            g.id,
          );
        })}
      </ScrollView>
    </View>
  );
}
