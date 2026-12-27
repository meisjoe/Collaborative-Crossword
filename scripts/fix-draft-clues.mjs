// Replaces draft clues ("(clue needed)", "(form of ___)", "(usually plural)")
// in puzzles already in the database with written clues from the clue bank,
// and drops draft hints. Safe to run again.
//
//   node scripts/fix-draft-clues.mjs          (show what would change)
//   node scripts/fix-draft-clues.mjs --go     (change it)
//
// Local stack by default; set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY for hosted.
import { serviceClient, isDraftClue, writtenClueFor } from "./load-puzzles.mjs";

const db = serviceClient();
const go = process.argv.includes("--go");
const levels = { easy: 1, medium: 2, hard: 3, expert: 3 };

async function all(table, columns, order) {
  // A stable order, so pages don't shift while rows are updated.
  const rows = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await db.from(table).select(columns).order(order[0]).order(order[1] ?? order[0]).order(order[2] ?? order[0]).range(from, from + 999);
    if (error) throw error;
    rows.push(...data);
    if (data.length < 1000) return rows;
  }
}

const puzzles = await all("puzzles", "id, size, difficulty, clues, puzzle_solutions(solution)", ["id"]);
let fixed = 0, missing = 0;
for (const p of puzzles) {
  const solution = p.puzzle_solutions?.solution ?? p.puzzle_solutions?.[0]?.solution;
  let changed = false;
  for (const dir of ["across", "down"]) {
    for (const c of p.clues[dir] ?? []) {
      if (!isDraftClue(c.clue)) continue;
      const answer = c.cells.map(([r, col]) => solution[r * p.size + col]).join("");
      try {
        const clue = writtenClueFor(answer, levels[p.difficulty] ?? 2);
        console.log(`${p.id} ${c.number}${dir[0].toUpperCase()} ${answer}: "${c.clue}" -> "${clue}"`);
        c.clue = clue;
        changed = true;
        fixed++;
      } catch (e) {
        console.log(`${p.id}: ${e.message}`);
        missing++;
      }
    }
  }
  if (changed && go) {
    const { error } = await db.from("puzzles").update({ clues: p.clues }).eq("id", p.id);
    if (error) throw error;
  }
}

const words = await all("puzzle_words", "puzzle_id, dir, number, alt_clues", ["puzzle_id", "dir", "number"]);
let hints = 0;
for (const w of words) {
  const keep = (w.alt_clues ?? []).filter((a) => !isDraftClue(a));
  if (keep.length === (w.alt_clues ?? []).length) continue;
  hints += w.alt_clues.length - keep.length;
  if (go) {
    const { error } = await db.from("puzzle_words").update({ alt_clues: keep }).match({ puzzle_id: w.puzzle_id, dir: w.dir, number: w.number });
    if (error) throw error;
  }
}
console.log(`${go ? "Fixed" : "Would fix"} ${fixed} clues and ${go ? "dropped" : "would drop"} ${hints} draft hints in ${puzzles.length} puzzles.${missing ? ` ${missing} words still need a written clue (add them to generator/data/claude-clues.tsv).` : ""}`);
