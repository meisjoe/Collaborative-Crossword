// Feature requests: shared types and labels for the players' list and the
// staff page.

export type FeatureStatus = "review" | "open" | "planned" | "in_progress" | "done" | "declined";

export type FeatureRequest = {
  id: number;
  title: string;
  details: string | null;
  status: FeatureStatus;
  staff_note: string | null;
  created_at: string;
  votes: number;
  i_voted: boolean;
  mine: boolean;
};

/** Staff only (moderators and admins): includes donation amounts. */
export type AdminFeatureRequest = Omit<FeatureRequest, "i_voted" | "mine"> & {
  donated_cents: number;
  donors: number;
  hidden: boolean;
  merged_into: number | null;
  created_by: string | null;
  author_name: string | null;
  updated_at: string;
  updated_by_name: string | null;
};

export const STATUS_LABEL: Record<FeatureStatus, string> = {
  review: "Waiting for review",
  open: "Suggested",
  planned: "Planned",
  in_progress: "In progress",
  done: "Done",
  declined: "Not planned",
};

export const STATUS_ORDER: FeatureStatus[] = ["review", "open", "planned", "in_progress", "done", "declined"];

/** Still collecting votes. */
export const isActive = (s: FeatureStatus) => s === "open" || s === "planned" || s === "in_progress";

export function formatMoney(cents: number) {
  const n = Number(cents) / 100;
  return n % 1 === 0 ? `$${n.toFixed(0)}` : `$${n.toFixed(2)}`;
}

/** "12 votes", plus "· $15 from 3 supporters" on the staff page. */
export function supportLine(r: { votes: number; donated_cents?: number; donors?: number }) {
  const v = Number(r.votes);
  const parts = [`${v} vote${v === 1 ? "" : "s"}`];
  if (r.donated_cents && Number(r.donated_cents) > 0) parts.push(`${formatMoney(r.donated_cents)} from ${r.donors} supporter${Number(r.donors) === 1 ? "" : "s"}`);
  return parts.join(" · ");
}
