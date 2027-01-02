// Writes Letter Set puzzles into a migration: the letters, required-word
// counts by length, totals, the hidden answer lists, and a daily schedule.
//
//   node scripts/letter-puzzles-sql.mjs <count> <seed> <first daily YYYY-MM-DD> <days> <out.sql> [--replace]
//
// Puzzles with 28 or more words go first, so the first <days> (one daily date
// each from <first daily>) are the fuller ones; the rest are for extra games.
// --replace: clear the existing Letter Set puzzles and games first.
import { writeFileSync } from "node:fs";
import { makePuzzles, points } from "../generator/letter-game.mjs";

const [count = "1200", seed = "7", first = "2027-01-01", days = "365", out] = process.argv.slice(2);
if (!out) throw new Error("usage: node scripts/letter-puzzles-sql.mjs <count> <seed> <first daily> <days> <out.sql>");
const made = makePuzzles({ count: Number(count), seed: Number(seed) });
const puzzles = [...made.filter((p) => p.common.length >= 28), ...made.filter((p) => p.common.length < 28)];
const q = (s) => `'${s.replace(/'/g, "''")}'`;
const arr = (a) => `array[${a.map(q).join(",")}]::text[]`;
const day = (i) => new Date(Date.parse(first + "T00:00:00Z") + i * 86400000).toISOString().slice(0, 10);

let sql = `-- ${puzzles.length} Letter Set puzzles (generator/letter-game.mjs, seed ${seed}); dailies from ${first} for ${days} days.\n`;
sql += "-- Made by scripts/letter-puzzles-sql.mjs.\n\n";
if (process.argv.includes("--replace"))
  sql += "-- Replaces the earlier puzzles (and any games of them).\ndelete from letter_finds;\ndelete from letter_games;\ndelete from letter_answers;\ndelete from letter_puzzles;\n\n";
for (const [i, p] of puzzles.entries()) {
  const letters = p.letters.join("");
  const counts = {};
  for (const w of p.common) counts[w.length] = (counts[w.length] ?? 0) + 1;
  const total = p.common.reduce((n, w) => n + points(w, p.letters), 0);
  const daily = i < Number(days) ? q(day(i)) : "null";
  sql += `with p as (insert into letter_puzzles (letters, counts, total_words, total_points, daily_on) values (${q(letters)}, ${q(JSON.stringify(counts))}, ${p.common.length}, ${total}, ${daily}) returning id)\n`;
  sql += `insert into letter_answers (puzzle_id, words, bonus) select id, ${arr(p.common)}, ${arr(p.bonus)} from p;\n`;
}
writeFileSync(out, sql);
console.log(`${puzzles.length} puzzles -> ${out}`);
