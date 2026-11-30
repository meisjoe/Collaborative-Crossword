// The clue bank (data/clue-bank.tsv, built by scripts/build-clue-bank.mjs):
// several clues per answer, each rated 1 easy / 2 medium / 3 hard, best first.

import fs from "node:fs";

const LEVEL = { easy: 1, medium: 2, hard: 3, expert: 3 };
// Which kinds of clue can be the clue itself, best first. Hand-written and
// Claude-written descriptions lead; synonyms only when nothing else exists;
// dictionary definitions are only ever hints.
const MAIN = ["curated", "claude", "phrase-blank", "wordnet-abbreviation", "wordnet-category", "derived", "wordnet-synonym"];
const rank = (c) => {
  const i = MAIN.indexOf(c.source);
  return i < 0 ? 99 : i;
};
// Which clue difficulty to try first, then next, for each puzzle level.
const PREFERENCE = { easy: [1, 2, 3], medium: [2, 1, 3], hard: [3, 2, 1], expert: [3, 2, 1] };

export class ClueBank {
  constructor(file = new URL("../data/clue-bank.tsv", import.meta.url)) {
    this.clues = new Map(); // ANSWER -> [{ clue, difficulty, source }]
    if (!fs.existsSync(file)) return;
    for (const line of fs.readFileSync(file, "utf8").split("\n")) {
      if (!line || line.startsWith("#")) continue;
      const [answer, difficulty, source, clue] = line.split("\t");
      if (!this.clues.has(answer)) this.clues.set(answer, []);
      this.clues.get(answer).push({ clue, difficulty: Number(difficulty), source });
    }
  }

  get size() {
    let n = 0;
    for (const list of this.clues.values()) n += list.length;
    return n;
  }

  has(answer) {
    return this.clues.has(answer);
  }

  /** Can this answer get a descriptive clue (hand-written, Claude's, or a common phrase)? */
  canClue(answer) {
    return (this.clues.get(answer) ?? []).some((c) => rank(c) <= MAIN.indexOf("wordnet-abbreviation"));
  }

  /** Does this answer have a hand-written (curated or Claude) clue? */
  hasWritten(answer) {
    return (this.clues.get(answer) ?? []).some((c) => c.source === "curated" || c.source === "claude");
  }

  /**
   * A clue for each answer, suited to the puzzle's level, plus hints (other
   * clues for the same answer, easiest first). No clue is used twice in a
   * puzzle. Answers not in the bank are left out of the result.
   * @param {{answer:string, id:string}[]} slots
   * @returns {Map<string, {clue:string, alternates:string[], clueDifficulty:number, source:string}>} keyed by id
   */
  cluesFor(slots, level = "medium") {
    const order = PREFERENCE[level] ?? PREFERENCE.medium;
    const used = new Set();
    const out = new Map();
    for (const s of slots) {
      const list = (this.clues.get(s.answer) ?? []).filter((c) => !used.has(c.clue.toLowerCase()));
      if (!list.length) continue;
      // The clue itself is never a dictionary definition (unless that's all there is).
      // Hand-written clues first within each difficulty; the file keeps the rest best-first.
      // The best kind available, then the difficulty that suits the level.
      const best = Math.min(...list.map(rank));
      const from = list.filter((c) => rank(c) === best);
      const pick = order.map((d) => from.find((c) => c.difficulty === d)).find(Boolean) ?? from[0];
      used.add(pick.clue.toLowerCase());
      // Hints should help: a definition first (it explains), then the easiest other clues.
      const hints = list
        .filter((c) => c !== pick)
        .sort((a, b) => (b.source === "wordnet-definition") - (a.source === "wordnet-definition") || a.difficulty - b.difficulty)
        .slice(0, 3)
        .map((c) => c.clue);
      out.set(s.id, { clue: pick.clue, alternates: hints, clueDifficulty: pick.difficulty, source: pick.source });
    }
    return out;
  }
}

export const levelNumber = (level) => LEVEL[level] ?? 2;
