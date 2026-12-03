/**
 * The letter for someone's dot: the first letter of their name, skipping a
 * leading "The", "A" or "An" ("The Puzzler" → P). Emoji and accented letters
 * count as one character.
 */
export function initial(name: string | undefined | null): string {
  const n = (name ?? "").trim();
  const rest = n.replace(/^(the|an|a)\s+/i, "");
  const from = rest || n;
  const ch = Array.from(from.replace(/^[^\p{L}\p{N}\p{Extended_Pictographic}]+/u, ""))[0] ?? Array.from(from)[0] ?? "?";
  return ch.toLocaleUpperCase();
}
