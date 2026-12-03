// Measures how hard a puzzle's vocabulary is, from US usage frequency
// and the dictionary. (How tricky the clues are is set separately by
// --difficulty and handled by the clue writer.)

import { tierOf, TIERS, KNOWN_WITHOUT_DICTIONARY } from "./lexicon.js";

// A puzzle's vocabulary rating comes from the share of its answers that are
// "less common" or "rare" in US usage. Calibrated on generated puzzles.
export const RATINGS = [
  { name: "easy", maxRare: 0, maxUncommon: 0.1 },
  { name: "medium", maxRare: 0.05, maxUncommon: 0.25 },
  { name: "hard", maxRare: 1, maxUncommon: 1 },
];
export const LEVELS = RATINGS.map((r) => r.name);

/**
 * Default word-familiarity floor (--min-score) for the filler. Big grids need
 * more words to choose from, so the floor drops as the grid grows.
 * Score = (Zipf - 1) * 15: 40 = Zipf 3.7, 30 = Zipf 3, 20 = Zipf 2.3.
 */
export function defaultMinScore(difficulty, size) {
  // Expert 21x21: 18 keeps very unfamiliar words to a few a grid and fills fastest (tested 14, 16, 18).
  const table = { easy: [40, 34, 28, 24, 24], medium: [30, 28, 24, 22, 22], hard: [20, 20, 18, 16, 14], expert: [16, 16, 14, 12, 18] };
  const col = size <= 7 ? 0 : size <= 9 ? 1 : size <= 11 ? 2 : size <= 15 ? 3 : 4;
  return table[difficulty][col];
}

/**
 * Hard vocabulary: words this unfamiliar (PUBERULENT, NOOTKA, ARIOSO) are fine
 * now and then, but a puzzle gets only a few; its difficulty should come mostly
 * from the clues. At most this many a puzzle, by level.
 */
export const OBSCURE_SCORE = 20;
export const MAX_OBSCURE = { easy: 0, medium: 1, hard: 3, expert: 4 };

/** How much randomness the filler adds to word preference: more = rarer words slip in. */
export const JITTER = { easy: 10, medium: 15, hard: 15, expert: 15 };

/**
 * Word familiarity each level aims for (score = (Zipf - 1) * 15). Easy takes the
 * most familiar words that fit; medium and hard aim lower, so the levels differ
 * mainly in their words. Override with --target-score.
 */
export const TARGET_SCORE = { easy: null, medium: 40, hard: 28, expert: 24 };

/**
 * @param {string[]} answers
 * @param {import("./lexicon.js").Lexicon} lex
 */
export function rateVocabulary(answers, lex) {
  const words = answers.map((a) => {
    const zipf = lex.zipf(a);
    const entry = lex.lookup(a);
    const abbreviation = lex.isAbbreviation(a);
    return {
      answer: a,
      zipf,
      tier: tierOf(zipf),
      inDictionary: !!entry || abbreviation || zipf >= KNOWN_WITHOUT_DICTIONARY,
      proper: !!entry?.proper,
      abbreviation,
    };
  });
  const avg = words.reduce((t, w) => t + w.zipf, 0) / words.length;
  const counts = Object.fromEntries(TIERS.map((t) => [t.name, 0]));
  for (const w of words) counts[w.tier]++;
  const rareShare = counts.rare / words.length;
  const uncommonShare = (counts.rare + counts["less common"]) / words.length;
  const rating = RATINGS.find((r) => rareShare <= r.maxRare && uncommonShare <= r.maxUncommon).name;
  return {
    rating,
    averageZipf: Number(avg.toFixed(2)),
    counts,
    hardest: [...words].sort((a, b) => a.zipf - b.zipf).slice(0, 5),
    notInDictionary: words.filter((w) => !w.inDictionary).map((w) => w.answer),
    abbreviations: words.filter((w) => w.abbreviation).map((w) => w.answer),
    words,
  };
}

export function describeRating(r) {
  const hardest = r.hardest.map((w) => `${w.answer} ${w.zipf.toFixed(1)}`).join(", ");
  return `Vocabulary difficulty: ${r.rating} (average US frequency ${r.averageZipf} Zipf; ` +
    `${r.counts["very common"]} very common, ${r.counts.common} common, ${r.counts["less common"]} less common, ${r.counts.rare} rare). ` +
    `Hardest: ${hardest}` +
    (r.abbreviations.length ? `. Abbreviations: ${r.abbreviations.join(", ")}` : "");
}
