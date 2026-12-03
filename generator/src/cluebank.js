// The clue bank (data/clue-bank.tsv, built by scripts/build-clue-bank.mjs):
// several clues per answer, each rated 1 easy / 2 medium / 3 hard, best first.

import fs from "node:fs";

const LEVEL = { easy: 1, medium: 2, hard: 3, expert: 3 };
// Which kinds of clue can be the clue itself, best first. Hand-written and
// Claude-written descriptions lead; "Kind of ..." categories come last (dull in
// numbers: at most one a puzzle); dictionary definitions are only ever hints.
const MAIN = ["curated", "claude", "phrase-blank", "wordnet-abbreviation", "derived", "wordnet-synonym", "wordnet-category"];
const MAX_CATEGORY = 1; // "Kind of ..." clues per puzzle
// Any "Kind of ..." clue, whichever list it came from (word forms borrow them too).
const isCategory = (c) => c.source === "wordnet-category" || /^kinds? of /i.test(c.clue);

/**
 * Does an automatic clue give part of the answer away? "Kind of plate" for
 * NAMEPLATE, "Set" for TYPESET. (Written clues are checked when written.)
 */
export function givesAway(answer, clue, source) {
  if (source === "curated" || source === "claude") return false;
  return (clue.match(/[A-Za-z]+/g) ?? []).some((w) => w.length >= 3 && answer.includes(w.toUpperCase()));
}

/**
 * A fill-in-the-blank has to be a phrase people know. Written blanks ("Rio ___",
 * "Baking ___") were chosen as common phrases; automatic ones built from word
 * lists ("___ area" for CATCHMENT) often aren't, so those need at least two
 * other words around the blank ("State of the ___").
 */
export function thinBlank(clue, source) {
  if (source === "curated" || source === "claude" || !/_{2,}/.test(clue)) return false;
  return (clue.replace(/_{2,}/g, " ").match(/[A-Za-z']+/g) ?? []).length < 2;
}
const rank = (c) => {
  const i = MAIN.indexOf(c.source);
  return i < 0 ? 99 : i;
};
// Which clue difficulty to try first, then next, for each puzzle level.
const PREFERENCE = { easy: [1, 2, 3], medium: [2, 1, 3], hard: [3, 2, 1], expert: [3, 2, 1] };

/**
 * Which clue to use, so a word that comes back doesn't always get the same one:
 * mostly the difficulty that suits the level, sometimes the next one along, and
 * any of the clues at that difficulty.
 */
function choose(from, order, rng) {
  const levels = order.filter((d) => from.some((c) => c.difficulty === d));
  if (!levels.length) return from[Math.floor(rng() * from.length)];
  const weights = [0.7, 0.25, 0.05].slice(0, levels.length);
  let r = rng() * weights.reduce((a, b) => a + b, 0);
  let level = levels[0];
  for (let i = 0; i < levels.length; i++) {
    if ((r -= weights[i]) < 0) {
      level = levels[i];
      break;
    }
  }
  const at = from.filter((c) => c.difficulty === level);
  return at[Math.floor(rng() * at.length)];
}

export class ClueBank {
  constructor(file = new URL("../data/clue-bank.tsv", import.meta.url)) {
    this.clues = new Map(); // ANSWER -> [{ clue, difficulty, source }]
    if (!fs.existsSync(file)) return;
    for (const line of fs.readFileSync(file, "utf8").split("\n")) {
      if (!line || line.startsWith("#")) continue;
      const [answer, difficulty, source, clue] = line.split("\t");
      if (!this.clues.has(answer)) this.clues.set(answer, []);
      if (givesAway(answer, clue, source) || thinBlank(clue, source)) continue;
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

  /** Is a "Kind of ..." category the best clue this answer can get? */
  onlyCategory(answer) {
    const list = (this.clues.get(answer) ?? []).filter((c) => rank(c) < 99);
    return list.length > 0 && list.every(isCategory);
  }

  /** Does this answer have a hand-written (curated or Claude) clue? */
  hasWritten(answer) {
    return (this.clues.get(answer) ?? []).some((c) => c.source === "curated" || c.source === "claude");
  }

  /**
   * A clue for each answer, suited to the puzzle's level, plus hints (other
   * clues for the same answer, easiest first). No clue is used twice in a
   * puzzle. Answers not in the bank are left out of the result. `rng` picks
   * among equally good clues (pass a seeded one to reproduce a puzzle).
   * @param {{answer:string, id:string}[]} slots
   * @returns {Map<string, {clue:string, alternates:string[], clueDifficulty:number, source:string}>} keyed by id
   */
  cluesFor(slots, level = "medium", rng = Math.random) {
    const order = PREFERENCE[level] ?? PREFERENCE.medium;
    const used = new Set();
    const out = new Map();
    let categories = 0;
    for (const s of slots) {
      const list = (this.clues.get(s.answer) ?? []).filter((c) => !used.has(c.clue.toLowerCase()));
      if (!list.length) continue;
      // The clue itself is the best kind available (never a dictionary
      // definition while anything else will do), at the difficulty that suits
      // the level. Past the puzzle's one "Kind of ..." clue, anything else there
      // is comes first, even a definition.
      let candidates = list;
      if (categories >= MAX_CATEGORY) {
        const rest = list.filter((c) => !isCategory(c));
        if (rest.length) candidates = rest;
      }
      // Hand-written and Claude-written clues are one tier: a description from
      // either beats a one-word synonym from either.
      const written = candidates.filter((c) => c.source === "curated" || c.source === "claude");
      const describedWritten = written.filter((c) => /\s/.test(c.clue.trim()) && !isCategory(c));
      if (describedWritten.length) candidates = describedWritten;
      const best = Math.min(...candidates.map(rank));
      let from = candidates.filter((c) => rank(c) === best);
      // A description beats a one-word synonym ("Fib" for LIE) when there's a choice.
      const described = from.filter((c) => /\s/.test(c.clue.trim()));
      if (described.length) from = described;
      const pick = choose(from, order, rng);
      used.add(pick.clue.toLowerCase());
      if (isCategory(pick)) categories++;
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
