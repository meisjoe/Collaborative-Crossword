// Chat is text only: no links. This mirrors the server's contains_link() check
// (supabase/migrations/20261128110000_no_links.sql) so people get a clear
// message before sending; the server enforces it either way.

const ANY_CASE = [
  /[a-z][a-z0-9+.-]*:\/\//i, // https://, any scheme://
  /\b(www|ftp)\./i,
  /\b(mailto|javascript):/i,
  /\bdata:[a-z]+\//i,
  /\b(tel|sms):\+?[0-9]/i,
  /[a-z0-9-]+\.(com|net|org|edu|gov|io|ly|gg|app|tv|xyz|info|biz|uk|ru|cn|link|site|online|live|gl|ai|dev|page|shop|store|club|top|tk|ml|ga|cf|gq|wtf|lol|chat|social|network)\b/i,
  /\b[a-z0-9-]+\s*[([]?\s*dot\s*[)\]]?\s*(com|net|org|io|co|gg|ly|me)\b/i,
];
// Endings that are also everyday words only count in lowercase ("Thanks.So fun" is fine).
const LOWERCASE_ONLY = /[a-z0-9-]+\.(co|me|us|ca|de|to|be|in|au|fr|jp|es|it|nl|cc|ws|fm|im|sh|so|vc|fun)\b/;

export function containsLink(text: string) {
  return ANY_CASE.some((r) => r.test(text)) || LOWERCASE_ONLY.test(text);
}

export const NO_LINKS_MESSAGE = "Links aren't allowed in chat. Emojis are fine!";
export const NO_LINKS_IN_NAMES = "Names can't contain links or web addresses.";
