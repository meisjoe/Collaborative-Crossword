// Turn database error codes into words people understand.
const MESSAGES: Record<string, string> = {
  not_signed_in: "Please sign in first.",
  friend_code_not_found: "That friend link isn't valid anymore.",
  cannot_friend_self: "That's your own friend link. Share it with someone else!",
  not_friends: "You can only add people you're friends with.",
  not_group_owner: "Only the group's owner can do that.",
  not_a_member: "You're not in that group.",
  invite_not_found: "That invite link isn't valid anymore. Ask for a new one.",
  use_leave_group: "To remove yourself, leave the group instead.",
  daily_limit_reached: "You've used today's free puzzles.",
  no_puzzle_available: "No puzzles of that kind are ready right now. Try another size or difficulty.",
  not_a_square: "That's a black square.",
  game_finished: "This puzzle is already solved.",
  square_revealed: "That square was revealed and can't be changed.",
  not_a_player: "You're not part of this puzzle.",
  no_more_hints: "No more hints for this word.",
  color_taken: "Someone in this group already has that color.",
  links_not_allowed_in_name: "Names can't contain links or web addresses.",
  links_not_allowed: "Links aren't allowed in chat. Emojis are fine!",
  puzzle_already_seen: "Someone playing has already seen that puzzle. Pick another.",
  no_shared_group: "You can only send requests to people in one of your groups.",
  no_such_request: "That request isn't there anymore.",
  not_a_color: "Pick one of the colors shown.",
  no_such_word: "Pick a word first.",
  account_suspended: "This account has been suspended.",
  "User is banned": "This account has been suspended.",
  not_admin: "Only admins can do that.",
  reason_required: "Please give a reason.",
  cannot_ban_self: "You can't ban your own account.",
  cannot_ban_admin: "Admins can't be banned. Remove their admin access first.",
  already_banned_or_missing: "That account is already banned.",
  already_unlimited: "They already have free access with no end date.",
  no_free_access: "They don't have any free access to end.",
  credits_out_of_range: "Give between 1 and 1000 credits.",
  too_many_tickets: "You've sent a lot of messages to support today. We'll reply soon!",
  no_such_ticket: "That conversation isn't there anymore.",
  confirm_email_first: "Please confirm with the code we emailed you first.",
  "Database error updating user": "Please confirm with the code we emailed you first.",
  use_change_display_name: "Change your name from Me → Change name.",
  name_change_too_soon: "You changed your name recently. Try again later.",
  bad_name_length: "Names can be 1 to 40 characters.",
  same_name: "That's your name already.",
  "Token has expired or is invalid": "That code is wrong or has expired. Send a new one.",
  "already been registered": "That email is used by another account.",
  "Email rate limit exceeded": "Too many emails sent. Please try again in a little while.",
  "should be different from the old password": "Choose a password you haven't used here before.",
  "Signups not allowed for otp": "There's no account with that email.",
  two_factor_required: "Enter the code from your authenticator app first.",
  admin_needs_two_factor: "Admin tools need two-factor authentication. Turn it on in Me → Two-factor authentication.",
  too_many_attempts: "Too many tries. Please wait an hour and try again.",
  no_two_factor: "Two-factor isn't on for that account.",
  "Invalid TOTP code": "That code didn't work. Codes change every 30 seconds; check the time on your phone is right.",
  clue_contains_answer: "The clue can't contain the answer.",
  bad_clue: "Clues can be 1 to 80 characters.",
  "Invalid login credentials": "Wrong email or password.",
  "User already registered": "There's already an account with that email. Try signing in.",
};

export function friendlyError(e: unknown): string {
  const raw = e instanceof Error ? e.message : typeof e === "object" && e && "message" in e ? String((e as any).message) : String(e);
  for (const [code, text] of Object.entries(MESSAGES)) if (raw.includes(code)) return text;
  return raw || "Something went wrong. Please try again.";
}

export function isLimitError(e: unknown) {
  return String((e as any)?.message ?? e).includes("daily_limit_reached");
}
