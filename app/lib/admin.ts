import { useEffect, useState } from "react";
import { getCalendars } from "expo-localization";
import { supabase } from "./supabase";
import { useAuth } from "./auth";

/**
 * Staff roles, lowest first. Clue editors flag and rewrite clues; moderators
 * can also give free access and credits, ban, and change names; admins can do
 * everything. (The server checks every action too.)
 */
export type StaffRole = "clue_editor" | "moderator" | "admin";
export const RANK: Record<StaffRole, number> = { clue_editor: 1, moderator: 2, admin: 3 };
export const ROLE_NAME: Record<StaffRole, string> = { clue_editor: "clue editor", moderator: "moderator", admin: "admin" };
export const atLeast = (role: StaffRole | null | undefined, min: StaffRole) => !!role && RANK[role] >= RANK[min];

/** The signed-in account's staff role, if any (null: none; undefined: still checking). */
export function useStaffRole() {
  const { session } = useAuth();
  const [role, setRole] = useState<StaffRole | null | undefined>(undefined);
  useEffect(() => {
    if (!session) return setRole(null);
    supabase.rpc("am_i_staff").then(({ data }) => setRole((data as StaffRole) ?? null));
  }, [session]);
  return role;
}

/** Whether the account has any staff role (the "Admin" menu entry). */
export function useIsAdmin() {
  const role = useStaffRole();
  return role === undefined ? null : !!role;
}

/**
 * Can this account use a staff tool that needs at least `min` right now?
 * Staff need two-factor on. `role` is the account's own role, for pages that
 * show more to higher roles.
 */
export function useStaffAccess(min: StaffRole = "admin") {
  const { session } = useAuth();
  const [state, setState] = useState<{ access: "loading" | "no" | "needs-two-factor" | "ok"; role: StaffRole | null }>({ access: "loading", role: null });
  useEffect(() => {
    if (!session) return;
    supabase.rpc("my_security_status").then(({ data }) => {
      const role = (data?.staff_role as StaffRole) ?? null;
      setState({ role, access: !atLeast(role, min) ? "no" : !data.two_factor ? "needs-two-factor" : "ok" });
    });
  }, [session, min]);
  return state;
}

/** Can this account use admin tools right now? (Full admins; see useStaffAccess for lower roles.) */
export function useAdminAccess(min: StaffRole = "admin") {
  return useStaffAccess(min).access;
}

/** Days and weeks in admin stats follow this device's clock. */
export const adminTz = () => getCalendars()[0]?.timeZone ?? "UTC";

export type Period = "day" | "week" | "month" | "year";
export const PERIODS: { value: Period; label: string }[] = [
  { value: "day", label: "Day" },
  { value: "week", label: "Week" },
  { value: "month", label: "Month" },
  { value: "year", label: "Year" },
];
export const PERIOD_NOW: Record<Period | "all", string> = { day: "Today", week: "This week", month: "This month", year: "This year", all: "All time" };

export type AdminUserRow = {
  id: string;
  display_name: string;
  email: string;
  joined_at: string;
  started: number;
  joined: number;
  solved: number;
  plan: string;
  banned: boolean;
  is_admin: boolean;
  staff_role: StaffRole | null;
};

export type UsageRow = { bucket: string; started: number; joined: number; solved: number; free: number; paid: number };

export type AdminUserDetail = {
  id: string;
  display_name: string;
  email: string;
  friend_code: string;
  time_zone: string;
  region: string | null;
  joined_at: string;
  last_sign_in_at: string | null;
  is_admin: boolean;
  two_factor: boolean;
  banned_at: string | null;
  ban_reason: string | null;
  subscription_until: string | null;
  subscription_source: string | null;
  gift_until: string | null;
  prize_until: string | null;
  credits: number;
  free_used_today: number;
  free_per_day: number;
  groups: number;
  friends: number;
  staff_role: StaffRole | null;
  totals: { started: number; joined: number; solved: number };
  actions: { action: string; details: Record<string, unknown>; at: string; by: string | null }[];
};

export type Ticket = {
  id: number;
  user_id: string;
  display_name: string;
  email: string;
  subject: string;
  status: "open" | "closed";
  updated_at: string;
  last_body: string | null;
  last_from_staff: boolean | null;
  messages: number;
};

/** "Mar 3, 2027" */
export const shortDate = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" }) : "—";

/** Label for a usage bucket: "Today", "Mon Mar 3", "Week of Mar 3", "March 2027", "2027". */
export function bucketLabel(bucket: string, period: Period, index: number) {
  const d = new Date(`${bucket}T12:00:00`);
  if (period === "day") return index === 0 ? "Today" : d.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });
  if (period === "week") return index === 0 ? "This week" : `Week of ${d.toLocaleDateString(undefined, { month: "short", day: "numeric" })}`;
  if (period === "month") return d.toLocaleDateString(undefined, { month: "long", year: "numeric" });
  return String(d.getFullYear());
}

const ACTION_WORDS: Record<string, (d: any) => string> = {
  give_access: (d) => (d.days ? `Gave ${d.days} days free${d.note ? ` (“${d.note}”)` : ""}` : `Gave free access with no end${d.note ? ` (“${d.note}”)` : ""}`),
  end_access: () => "Ended free access",
  give_credits: (d) => `Gave ${d.credits} puzzle credit${d.credits === 1 ? "" : "s"}`,
  ban: (d) => `Banned: ${d.reason}`,
  unban: () => "Unbanned",
  support_reply: () => "Replied to support",
  reset_two_factor: () => "Reset two-factor",
  staff_role: (d) => (d.to ? `Made ${ROLE_NAME[d.to as StaffRole]}` : `Removed as ${ROLE_NAME[d.from as StaffRole] ?? "staff"}`),
  rename: (d) => `Changed name from “${d.from}” to “${d.to}”`,
};
export const describeAction = (a: AdminUserDetail["actions"][number]) => (ACTION_WORDS[a.action]?.(a.details) ?? a.action);
