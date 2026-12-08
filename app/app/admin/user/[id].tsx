import { useCallback, useEffect, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { Stack, useLocalSearchParams, useRouter } from "expo-router";
import { supabase } from "../../../lib/supabase";
import { useTheme } from "../../../lib/theme";
import { friendlyError } from "../../../lib/errors";
import { confirm } from "../../../lib/confirm";
import { timeAgo } from "../../../lib/play";
import {
  PERIODS,
  RANK,
  ROLE_NAME,
  adminTz,
  bucketLabel,
  describeAction,
  shortDate,
  useStaffAccess,
  type AdminUserDetail,
  type StaffRole,
  type Period,
  type Ticket,
  type UsageRow,
} from "../../../lib/admin";
import { Body, Button, Card, Chips, ErrorText, Field, Heading, Loading, Screen } from "../../../components/ui";
import { adminGate, Stat } from "../../../components/AdminBits";
import { useAuth } from "../../../lib/auth";

type Length = "7" | "30" | "365" | "custom" | "forever";

/** One account, for support: plan, usage, and staff actions (moderators and admins). */
export default function AdminUser() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const t = useTheme();
  const router = useRouter();
  const { access, role: myRole } = useStaffAccess("moderator");
  const ok = access === "ok";
  const isAdmin = ok && myRole === "admin";
  const { session } = useAuth();
  const [staffPick, setStaffPick] = useState<StaffRole | "none">("none");
  const [user, setUser] = useState<AdminUserDetail | null>(null);
  const [period, setPeriod] = useState<Period>("day");
  const [usage, setUsage] = useState<UsageRow[] | null>(null);
  const [newName, setNewName] = useState("");
  const [tickets, setTickets] = useState<Ticket[]>([]);
  const [length, setLength] = useState<Length>("30");
  const [customDays, setCustomDays] = useState("");
  const [note, setNote] = useState("");
  const [credits, setCredits] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [done, setDone] = useState("");

  const load = useCallback(async () => {
    const [{ data, error }, { data: tk }] = await Promise.all([
      supabase.rpc("admin_user_detail", { u: id }),
      // The support inbox is for admins.
      isAdmin ? supabase.rpc("admin_tickets", { want_status: "all", for_user: id }) : Promise.resolve({ data: [] }),
    ]);
    if (error) return setError(friendlyError(error));
    setUser(data as AdminUserDetail);
    setStaffPick((data as AdminUserDetail).staff_role ?? "none");
    setTickets((tk as Ticket[]) ?? []);
  }, [id, isAdmin]);

  useEffect(() => {
    if (ok) load();
  }, [ok, load]);

  useEffect(() => {
    if (!ok) return;
    setUsage(null);
    supabase.rpc("admin_user_usage", { u: id, period, tz: adminTz() }).then(({ data }) => setUsage((data as UsageRow[]) ?? []));
  }, [ok, id, period]);

  async function act(key: string, fn: string, args: Record<string, unknown>, message: string) {
    setError("");
    setDone("");
    setBusy(key);
    const { error } = await supabase.rpc(fn, { u: id, ...args });
    setBusy("");
    if (error) return setError(friendlyError(error));
    setDone(message);
    load();
  }

  const gate = adminGate(access);
  if (gate) return gate;
  if (!user) return error ? <Screen><ErrorText>{error}</ErrorText></Screen> : <Loading />;

  // Moderators act on players: not on themselves, and not on staff at their level or above.
  const canAct = isAdmin || (user.id !== session?.user.id && (!user.staff_role || RANK[user.staff_role] < RANK[myRole!]));
  const days = length === "forever" ? null : length === "custom" ? parseInt(customDays, 10) : parseInt(length, 10);
  const daysValid = days === null || (Number.isInteger(days) && days > 0);
  const maxUsage = Math.max(1, ...(usage ?? []).map((r) => r.started + r.joined));

  async function giveAccess() {
    const what = days === null ? "unlimited puzzles with no end date" : `${days} days of unlimited puzzles`;
    if (!(await confirm("Give free access?", `${user!.display_name} gets ${what}.`, "Give"))) return;
    act("access", "admin_give_access", { days, note: note.trim() || null }, days === null ? "Free access given, with no end date." : `${days} days of free access given.`);
    setNote("");
  }
  async function rename() {
    const to = newName.trim();
    if (!(await confirm("Change name?", `“${user!.display_name}” will show as “${to}” everywhere: groups, chat, leaderboards and friends.`, "Change"))) return;
    act("rename", "admin_rename_user", { new_name: to }, `Name changed to “${to}”.`);
    setNewName("");
  }
  async function ban() {
    if (!(await confirm("Ban this account?", `${user!.display_name} will be signed out everywhere, can't sign in, and is removed from their groups.`, "Ban"))) return;
    act("ban", "admin_ban", { reason: reason.trim() }, "Account banned.");
    setReason("");
  }

  const plan = [
    user.subscription_until && `Subscribed until ${shortDate(user.subscription_until)} (${user.subscription_source})`,
    user.gift_until && (user.gift_until === "forever" ? "Free access, no end date" : `Free access until ${shortDate(user.gift_until)}`),
    user.prize_until && `Prize week until ${shortDate(user.prize_until)}`,
  ].filter(Boolean) as string[];

  return (
    <Screen>
      <Stack.Screen options={{ title: user.display_name }} />
      {user.banned_at && (
        <Card style={{ borderColor: t.wrong, gap: 8 }}>
          <Text style={{ color: t.wrong, fontWeight: "700", fontSize: 16 }} testID="banned-banner">
            Banned {shortDate(user.banned_at)}: {user.ban_reason}
          </Text>
          {canAct && <Button kind="secondary" title="Unban" busy={busy === "unban"} onPress={() => act("unban", "admin_unban", {}, "Account unbanned. They can sign in again and rejoin groups by invite.")} testID="unban" />}
        </Card>
      )}
      <ErrorText>{error}</ErrorText>
      {done ? <Text style={{ color: t.success, fontWeight: "600" }} testID="admin-done">{done}</Text> : null}

      <Card>
        <Heading>Account</Heading>
        <Body style={{ fontWeight: "700" }}>
          {user.display_name}
          {user.staff_role ? <Text style={{ color: t.accent }} testID="admin-user-role"> · {ROLE_NAME[user.staff_role]}</Text> : null}
        </Body>
        <Body muted style={{ fontSize: 14 }}>
          {user.email}
          {"\n"}Joined {shortDate(user.joined_at)} · last signed in {user.last_sign_in_at ? timeAgo(user.last_sign_in_at) : "never"}
          {"\n"}Friend code {user.friend_code} · {user.time_zone}
          {"\n"}In {user.groups} group{user.groups === 1 ? "" : "s"} · {user.friends} friend{user.friends === 1 ? "" : "s"}
          {"\n"}Two-factor: <Text testID="admin-two-factor">{user.two_factor ? "on" : "off"}</Text>
        </Body>
        {canAct && (
        <View style={{ flexDirection: "row", gap: 8, alignItems: "flex-end" }}>
          <View style={{ flex: 1 }}>
            <Field label="Change name" value={newName} onChangeText={setNewName} placeholder={user.display_name} maxLength={40} testID="admin-new-name" />
          </View>
          <Button title="Change" busy={busy === "rename"} disabled={!newName.trim() || newName.trim() === user.display_name} onPress={rename} testID="admin-rename" />
        </View>
        )}
        {!canAct && (
          <Body muted style={{ fontSize: 14 }} testID="cannot-act">
            {user.id === session?.user.id ? "This is your own account: moderators can't change it here." : "Moderators can't change other staff at their level or above."}
          </Body>
        )}
        {isAdmin && user.two_factor && !user.is_admin && (
          <Button
            small
            kind="danger"
            title="Reset two-factor"
            busy={busy === "2fa"}
            onPress={async () => {
              if (!(await confirm("Reset two-factor?", `Only do this after checking it's really ${user.display_name} (e.g. they wrote from their account email). They can sign in with just their password or an emailed code, then set it up again.`, "Reset"))) return;
              act("2fa", "admin_reset_two_factor", {}, "Two-factor turned off. They can set it up again in Me → Two-factor authentication.");
            }}
            testID="reset-two-factor"
          />
        )}
      </Card>

      <Card>
        <Heading>Plan</Heading>
        <Body testID="admin-plan">{plan.length ? plan.join("\n") : "Free plan"}</Body>
        <Body muted style={{ fontSize: 14 }}>
          {user.free_used_today} of {user.free_per_day} free puzzles used today · {user.credits} credit{user.credits === 1 ? "" : "s"}
        </Body>
      </Card>

      {canAct && (
        <>
      <Card>
        <Heading>Give free unlimited puzzles</Heading>
        <Chips<Length>
          options={[
            { value: "7", label: "1 week" },
            { value: "30", label: "30 days" },
            { value: "365", label: "1 year" },
            { value: "custom", label: "Other…" },
            { value: "forever", label: "No end" },
          ]}
          value={length}
          onChange={setLength}
        />
        {length === "custom" && <Field label="Days" value={customDays} onChangeText={(v) => setCustomDays(v.replace(/\D/g, ""))} keyboardType="number-pad" testID="custom-days" />}
        <Field label="Note (optional, only staff see it)" value={note} onChangeText={setNote} maxLength={200} testID="access-note" />
        <Button title="Give free access" onPress={giveAccess} busy={busy === "access"} disabled={!daysValid || user.gift_until === "forever"} testID="give-access" />
        {user.gift_until === "forever" && <Body muted style={{ fontSize: 14 }}>They already have free access with no end date.</Body>}
        {user.gift_until && user.gift_until !== "forever" && <Body muted style={{ fontSize: 14 }}>More days are added after their current free access ends.</Body>}
        {user.gift_until && (
          <Button kind="danger" title="End free access now" busy={busy === "end"} onPress={() => act("end", "admin_end_access", {}, "Free access ended.")} testID="end-access" />
        )}
      </Card>

      <Card>
        <Heading>Give puzzle credits</Heading>
        <Body muted style={{ fontSize: 14 }}>One credit starts one puzzle after the daily free ones. Good for making up for a problem.</Body>
        <View style={{ flexDirection: "row", gap: 8, alignItems: "flex-end" }}>
          <View style={{ flex: 1 }}>
            <Field label="Credits" value={credits} onChangeText={(v) => setCredits(v.replace(/\D/g, ""))} keyboardType="number-pad" testID="credits" />
          </View>
          <Button
            kind="secondary"
            title="Give"
            busy={busy === "credits"}
            disabled={!(parseInt(credits, 10) > 0)}
            onPress={() => (act("credits", "admin_give_credits", { n: parseInt(credits, 10) }, `${credits} credits given.`), setCredits(""))}
            testID="give-credits"
          />
        </View>
      </Card>

        </>
      )}

      <Card>
        <Heading>Puzzles</Heading>
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
          <Stat label="Started (all time)" value={user.totals.started} testID="total-started" />
          <Stat label="Joined (all time)" value={user.totals.joined} />
          <Stat label="Solved (all time)" value={user.totals.solved} />
        </View>
        <Chips options={PERIODS} value={period} onChange={setPeriod} />
        <View style={{ flexDirection: "row", paddingVertical: 4 }}>
          <Text style={{ flex: 1, color: t.muted, fontSize: 12 }} />
          {["Started", "Free", "Paid", "Joined", "Solved"].map((h) => (
            <Text key={h} style={{ width: 52, textAlign: "right", color: t.muted, fontSize: 12 }}>{h}</Text>
          ))}
        </View>
        {usage === null ? (
          <Body muted>Loading…</Body>
        ) : (
          usage.map((r, i) => (
            <View key={r.bucket} style={{ borderTopWidth: 1, borderTopColor: t.line, paddingVertical: 6 }} testID={`usage-${i}`}>
              <View style={{ flexDirection: "row", alignItems: "center" }}>
                <Text style={{ flex: 1, color: t.text, fontSize: 14 }}>{bucketLabel(r.bucket, period, i)}</Text>
                {[r.started, r.free, r.paid, r.joined, r.solved].map((n, k) => (
                  <Text key={k} style={{ width: 52, textAlign: "right", color: n ? t.text : t.muted, fontSize: 14, fontWeight: k === 0 ? "700" : "400" }}>{n}</Text>
                ))}
              </View>
              <View style={{ flexDirection: "row", height: 4, marginTop: 4, borderRadius: 2, overflow: "hidden" }}>
                <View style={{ width: `${(r.started / maxUsage) * 100}%`, backgroundColor: t.accent }} />
                <View style={{ width: `${(r.joined / maxUsage) * 100}%`, backgroundColor: t.muted }} />
              </View>
            </View>
          ))
        )}
        <Body muted style={{ fontSize: 13 }}>
          Started = used one of their puzzles (free = a daily free one; paid = subscription, free access, prize or credit). Joined = played in someone else's. Bar: started in color, joined in gray.
        </Body>
      </Card>

      {isAdmin && (
      <Card>
        <Heading>Support</Heading>
        {tickets.length === 0 ? (
          <Body muted>No conversations.</Body>
        ) : (
          tickets.map((tk) => (
            <Pressable key={tk.id} onPress={() => router.push(`/support/${tk.id}`)} accessibilityRole="button">
              <Body>
                {tk.subject} <Text style={{ color: t.muted, fontSize: 13 }}>· {tk.status} · {timeAgo(tk.updated_at)}</Text>
              </Body>
            </Pressable>
          ))
        )}
      </Card>
      )}

      {/* Staff role: admins choose who's a clue editor or moderator (admins themselves are made from the command line). */}
      {isAdmin && !user.is_admin && (
        <Card>
          <Heading>Staff role</Heading>
          <Body muted style={{ fontSize: 14 }}>
            Clue editors can flag and rewrite clues. Moderators can also give free access and credits, ban, and change names. Both need two-factor on to use their tools.
          </Body>
          <Chips<StaffRole | "none">
            options={[
              { value: "none", label: "None" },
              { value: "clue_editor", label: "Clue editor" },
              { value: "moderator", label: "Moderator" },
            ]}
            value={staffPick}
            onChange={setStaffPick}
          />
          <Button
            kind="secondary"
            title="Save role"
            busy={busy === "role"}
            disabled={staffPick === (user.staff_role ?? "none")}
            onPress={() =>
              act("role", "admin_set_staff_role", { new_role: staffPick === "none" ? null : staffPick }, staffPick === "none" ? "No longer staff." : `Now a ${ROLE_NAME[staffPick]}.`)
            }
            testID="save-staff-role"
          />
        </Card>
      )}

      {canAct && !user.banned_at && !user.is_admin && (
        <Card>
          <Heading>Ban account</Heading>
          <Body muted style={{ fontSize: 14 }}>
            Signs them out everywhere and stops them signing in. They leave their groups (ownership passes to the most active member) and drop off the leaderboards. You can unban later.
          </Body>
          <Field label="Reason (only staff see it)" value={reason} onChangeText={setReason} maxLength={300} testID="ban-reason" />
          <Button kind="danger" title="Ban account" busy={busy === "ban"} disabled={!reason.trim()} onPress={ban} testID="ban" />
        </Card>
      )}

      {user.actions.length > 0 && (
        <Card>
          <Heading>Staff history</Heading>
          {user.actions.map((a, i) => (
            <Body key={i} style={{ fontSize: 14 }}>
              {describeAction(a)} <Text style={{ color: t.muted }}>· {a.by ?? "staff"} · {timeAgo(a.at)}</Text>
            </Body>
          ))}
        </Card>
      )}
    </Screen>
  );
}
