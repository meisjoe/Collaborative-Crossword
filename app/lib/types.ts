export type Profile = { id: string; display_name: string; friend_code: string; time_zone: string; region: string | null; region_updated_at: string | null };
export type Group = { id: string; name: string; owner_id: string; invite_code: string | null; created_at: string };
export type Member = { group_id: string; user_id: string; joined_at: string };
export type Difficulty = "easy" | "medium" | "hard" | "expert";
export type Clue = { number: number; clue: string; cells: [number, number][]; words?: number; /** A theme answer (starred). */ theme?: boolean };
export type Puzzle = {
  id: string;
  title: string;
  author: string;
  size: number;
  difficulty: Difficulty;
  difficulty_score: number | null;
  grid: (number | "#")[][];
  clues: { across: Clue[]; down: Clue[] };
  /** Themed puzzles: the theme's name, and a reveal shown once it's solved. */
  theme?: string | null;
  theme_note?: string | null;
  /** The Sunday it's the weekly puzzle for (YYYY-MM-DD). */
  weekly_on?: string | null;
};
export type Game = {
  id: string;
  puzzle_id: string;
  group_id: string | null;
  started_by: string;
  started_at: string;
  completed_at: string | null;
  paid_with: "free" | "subscription" | "gift" | "prize" | "credit" | "daily" | "race" | "replay" | "weekly";
  /** A free practice copy of a puzzle you'd already finished (no points). */
  replay_of?: string | null;
  /** The day, if this is that day's daily puzzle (YYYY-MM-DD). */
  daily?: string | null;
  /** The Sunday, if this is that week's Sunday puzzle (YYYY-MM-DD). */
  weekly?: string | null;
  /** The group race this board is in. */
  race_id?: string | null;
};
export type Cell = { game_id: string; idx: number; letter: string; filled_by: string | null; revealed: boolean };
export type Message = { id: number; group_id: string; game_id: string | null; user_id: string | null; body: string; created_at: string };
export type Allowance = { subscribed: boolean; gift_until: string | null; prize_until: string | null; free_per_day: number; free_used_today: number; credits: number };
export type Region = { code: string; name: string; short_name: string; sort: number; time_zone: string };
export type LeaderRow = { rank: number; user_id: string; display_name: string; region: string | null; points: number; is_me: boolean };
export type Prize = { week: string; region: string; user_id: string; points: number; starts_at: string; ends_at: string };
