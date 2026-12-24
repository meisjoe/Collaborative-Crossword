import { useCallback, useEffect, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { Stack, useFocusEffect, useRouter } from "expo-router";
import { supabase } from "../../lib/supabase";
import { useTheme } from "../../lib/theme";
import { friendlyError } from "../../lib/errors";
import { PERIODS, PERIOD_NOW, ROLE_NAME, adminTz, atLeast, useStaffAccess, type AdminUserRow, type Period } from "../../lib/admin";
import { Body, Button, Card, Chips, ErrorText, Field, Heading, Loading, Screen } from "../../components/ui";
import { adminGate, Stat } from "../../components/AdminBits";

type Overview = {
  accounts: number;
  banned: number;
  subscribed: number;
  free_access: number;
  open_tickets: number;
  periods: Record<Period, { new_accounts: number; active_players: number; puzzles_started: number; puzzles_solved: number; paid_starts: number; new_puzzles_made: number }>;
};

/**
 * Staff home. Admins: totals, the support inbox, excluded words, clues and
 * every account. Moderators: clues and accounts. Clue editors: clues.
 */
export default function AdminHome() {
  const t = useTheme();
  const router = useRouter();
  const { access, role } = useStaffAccess("clue_editor");
  const isAdmin = access === "ok" && role === "admin";
  const canModerate = access === "ok" && atLeast(role, "moderator");
  const [overview, setOverview] = useState<Overview | null>(null);
  const [statPeriod, setStatPeriod] = useState<Period>("day");
  const [listPeriod, setListPeriod] = useState<Period | "all">("week");
  const [search, setSearch] = useState("");
  const [users, setUsers] = useState<AdminUserRow[] | null>(null);
  const [error, setError] = useState("");
  const [openReports, setOpenReports] = useState<number | null>(null);
  const [openIdeas, setOpenIdeas] = useState<number | null>(null);
  const [stock, setStock] = useState<{ level: string; published: number; unseen_for_busiest: number; queued: number; target: number }[]>([]);

  useFocusEffect(
    useCallback(() => {
      if (!isAdmin) return;
      supabase.rpc("admin_overview", { tz: adminTz() }).then(({ data, error }) => (error ? setError(friendlyError(error)) : setOverview(data as Overview)));
      supabase.rpc("admin_puzzle_stock").then(({ data }) => setStock((data as any[]) ?? []));
    }, [isAdmin]),
  );

  useFocusEffect(
    useCallback(() => {
      if (!canModerate) return;
      supabase.rpc("admin_open_chat_reports").then(({ data }) => setOpenReports((data as number) ?? 0));
      supabase.rpc("admin_open_feature_reviews").then(({ data }) => setOpenIdeas(Number(data ?? 0)));
    }, [canModerate]),
  );

  useEffect(() => {
    if (!canModerate) return;
    const timer = setTimeout(async () => {
      const { data, error } = await supabase.rpc("admin_users", { search: search.trim(), period: listPeriod, tz: adminTz(), lim: 100 });
      if (error) return setError(friendlyError(error));
      setUsers(data as AdminUserRow[]);
    }, 250);
    return () => clearTimeout(timer);
  }, [canModerate, search, listPeriod]);

  const gate = adminGate(access);
  if (gate) return gate;
  const p = overview?.periods[statPeriod];

  const clues = (
    <Card>
      <Heading>Clues</Heading>
      <Body muted style={{ fontSize: 14 }}>Clues players flagged or struggle with. You can also flag a clue from the clue bar while solving.</Body>
      <Button kind={isAdmin ? "secondary" : "primary"} title="Clues to review" onPress={() => router.push("/admin/clues")} testID="admin-clues" />
    </Card>
  );

  return (
    <Screen>
      <Stack.Screen options={{ title: isAdmin ? "Admin" : "Staff tools" }} />
      {!isAdmin && (
        <Body muted style={{ fontSize: 14 }} testID="staff-role">
          You're a {ROLE_NAME[role!]}.{canModerate ? " You can look up accounts and give free access or credits, ban, and change names." : ""}
        </Body>
      )}
      {clues}
      {canModerate && (
        <Card>
          <Heading>Chat reports</Heading>
          <Body testID="open-chat-reports">
            {openReports == null ? "…" : openReports === 0 ? "Nothing waiting" : `${openReports} message${openReports === 1 ? "" : "s"} waiting for review`}
          </Body>
          <Button kind={openReports ? "primary" : "secondary"} title="Review chat reports" onPress={() => router.push("/admin/reports")} testID="admin-chat-reports" />
        </Card>
      )}
      {canModerate && (
        <Card>
          <Heading>Feature requests</Heading>
          <Body testID="open-feature-reviews">
            {openIdeas == null ? "…" : openIdeas === 0 ? "No new ideas to review" : `${openIdeas} new idea${openIdeas === 1 ? "" : "s"} to review`}
          </Body>
          <Body muted style={{ fontSize: 13 }}>Approve ideas for the public list, merge duplicates, and mark what's planned or done.</Body>
          <Button kind={openIdeas ? "primary" : "secondary"} title="Feature requests" onPress={() => router.push("/admin/features")} testID="admin-features" />
        </Card>
      )}
      {isAdmin && (
      <Card>
        <Heading>Support</Heading>
        <Body testID="open-tickets">
          {overview ? `${overview.open_tickets} open conversation${overview.open_tickets === 1 ? "" : "s"}` : "…"}
        </Body>
        <Button title="Open support inbox" onPress={() => router.push("/admin/support")} testID="admin-inbox" />
        <Button kind="secondary" title="Excluded words" onPress={() => router.push("/admin/words")} testID="admin-words" />
      </Card>
      )}

      {isAdmin && (
        <>
      <Card>
        <Heading>Puzzles ready</Heading>
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
          {stock.map((s) => (
            <Stat
              key={s.level}
              label={`${s.level[0].toUpperCase()}${s.level.slice(1)}: unplayed by the busiest player${s.queued ? ` (${s.queued} being made)` : ""}`}
              value={`${s.unseen_for_busiest} / ${s.target}`}
              testID={`stock-${s.level}`}
            />
          ))}
        </View>
        <Body muted style={{ fontSize: 13 }}>The puzzle worker makes more whenever a level drops below {stock[0]?.target ?? 20}.</Body>
      </Card>

      <Card>
        <Heading>Totals</Heading>
        {overview && (
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
            <Stat label="Accounts" value={overview.accounts} />
            <Stat label="Subscribed" value={overview.subscribed} />
            <Stat label="Free access (given)" value={overview.free_access} />
            <Stat label="Banned" value={overview.banned} />
          </View>
        )}
        <Chips options={PERIODS.map((x) => ({ ...x, label: PERIOD_NOW[x.value] }))} value={statPeriod} onChange={setStatPeriod} />
        {p && (
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
            <Stat label="Puzzles started" value={p.puzzles_started} testID="stat-started" />
            <Stat label="Puzzles solved" value={p.puzzles_solved} />
            <Stat label="Players active" value={p.active_players} />
            <Stat label="New accounts" value={p.new_accounts} />
            <Stat label="Starts not using a free puzzle" value={p.paid_starts} />
            <Stat label="New puzzles made" value={p.new_puzzles_made} />
          </View>
        )}
        <Body muted style={{ fontSize: 13 }}>Days and weeks follow this device's clock ({adminTz()}). Weeks start Monday.</Body>
      </Card>

        </>
      )}

      {canModerate && (
      <Card>
        <Heading>Accounts</Heading>
        <Field label="Search by name, email or friend code" value={search} onChangeText={setSearch} autoCapitalize="none" testID="admin-search" />
        <Chips
          options={[...PERIODS.map((x) => ({ value: x.value as Period | "all", label: PERIOD_NOW[x.value] })), { value: "all", label: "All time" }]}
          value={listPeriod}
          onChange={setListPeriod}
        />
        <Body muted style={{ fontSize: 13 }}>Busiest first. Started = used one of their puzzles; joined = played in someone else's.</Body>
        <ErrorText>{error}</ErrorText>
        {users === null ? (
          <Body muted>Loading…</Body>
        ) : users.length === 0 ? (
          <Body muted>No accounts match.</Body>
        ) : (
          users.map((u) => (
            <Pressable
              key={u.id}
              onPress={() => router.push(`/admin/user/${u.id}`)}
              accessibilityRole="button"
              testID={`admin-user-${u.email}`}
              style={({ pressed }) => ({ paddingVertical: 10, borderTopWidth: 1, borderTopColor: t.line, opacity: pressed ? 0.7 : 1, flexDirection: "row", gap: 10, alignItems: "center" })}
            >
              <View style={{ flex: 1 }}>
                <Text style={{ color: t.text, fontSize: 16, fontWeight: "600" }}>
                  {u.display_name}
                  {u.staff_role ? <Text style={{ color: t.accent }}> · {ROLE_NAME[u.staff_role]}</Text> : null}
                  {u.banned ? <Text style={{ color: t.wrong }}> · banned</Text> : null}
                </Text>
                <Text style={{ color: t.muted, fontSize: 13 }} numberOfLines={1}>
                  {u.email} · {u.plan}
                </Text>
              </View>
              <View style={{ alignItems: "flex-end" }}>
                <Text style={{ color: t.text, fontWeight: "700" }}>{u.started} started</Text>
                <Text style={{ color: t.muted, fontSize: 13 }}>{u.joined} joined · {u.solved} solved</Text>
              </View>
            </Pressable>
          ))
        )}
      </Card>
      )}
    </Screen>
  );
}
