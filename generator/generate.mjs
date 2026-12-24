#!/usr/bin/env node
// Generate original crossword puzzles.
//
//   node generate.mjs --size 7 --difficulty easy
//   node generate.mjs --size 5 --count 5 --no-clues
//   node generate.mjs --size 9 --theme "pizza night" --include PIZZA --include OVEN
//   node generate.mjs --layout layouts/mini.txt
//
// Run with --help for every option.

import fs from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { WordList } from "./src/wordlist.js";
import { randomLayout, parseLayout, defaultBlackRatio } from "./src/grid.js";
import { arrangeTheme, themedGridFor } from "./src/theme.js";
import { fillGrid } from "./src/fill.js";
import { writeClues, slotId } from "./src/clues.js";
import { toIpuz } from "./src/ipuz.js";
import { previewHtml } from "./src/preview.js";
import { toPuz } from "./src/puz.js";
import { Lexicon } from "./src/lexicon.js";
import { ClueBank } from "./src/cluebank.js";
import { rateVocabulary, describeRating, defaultMinScore, JITTER, LEVELS, TARGET_SCORE, OBSCURE_SCORE, MAX_OBSCURE } from "./src/difficulty.js";
import { fileURLToPath } from "node:url";

const HELP = `Usage: node generate.mjs [options]

  --size N            grid size, 3-21 (default 15, the size the app uses; expert is 21)
  --difficulty D      easy | medium | hard | expert (default medium; expert means 21x21). Mainly sets how familiar
                      the words are (US usage frequency): easy takes the most familiar
                      words that fit; also how tricky the clues are
  --theme TEXT        a theme for the clue writer to nod to
  --include WORD      a word that must be in the grid (repeatable)
  --theme-entry TEXT  a theme answer, e.g. "SNOW ANGEL" (repeatable, 1-5): they go in
                      symmetric across rows. Pairs must match in length; a lone
                      middle one needs an odd length. Marked as theme clues (starred).
  --layout FILE       use your own layout: one row per line, "#" black, "." white,
                      letters to pre-fill
  --count N           how many puzzles to make (default 1)
  --min-score N       override the word-familiarity floor, 0-60 (default depends on
                      difficulty and size; see README). Higher = more familiar
                      words but slower fill. Score 40 = Zipf 3.7, 30 = Zipf 3
  --target-score N    word familiarity to aim for, 0-60 (default: easy takes the
                      most familiar words; medium 40, hard 28)
  --max-word N        longest word allowed (default: grid size, 10 for 13+)
  --black-ratio R     share of black squares, e.g. 0.16
  --max-abbrevs N     most abbreviations (NASA, ETC) allowed in one puzzle
  --max-obscure N     most very unfamiliar words allowed in one puzzle
                      (default: easy 0, medium 1, hard 3, expert 4)
                      (default: about 1 per 10 answers)
  --no-abbreviations  don't use abbreviations at all
  --bank-clues        take clues from the clue bank (data/clue-bank.tsv) instead of
                      writing them with Claude. This is the default when
                      ANTHROPIC_API_KEY isn't set
  --no-clues          no clues at all
  --draft-clues       with --no-clues: rough clues from dictionary definitions,
                      for testing the app (not for publishing)
  --exclude-file F    more words to keep out, one per line (repeatable)
  --title TEXT        puzzle title
  --author TEXT       byline
  --seed N            random seed, to reproduce a puzzle
  --out DIR           where to write puzzles (default ./puzzles)
`;

const { values: opt } = parseArgs({
  options: {
    size: { type: "string", default: "15" },
    difficulty: { type: "string", default: "medium" },
    theme: { type: "string" },
    include: { type: "string", multiple: true, default: [] },
    "theme-entry": { type: "string", multiple: true, default: [] },
    layout: { type: "string" },
    count: { type: "string", default: "1" },
    "min-score": { type: "string" },
    "target-score": { type: "string" },
    "max-word": { type: "string" },
    "black-ratio": { type: "string" },
    "no-clues": { type: "boolean", default: false },
    "draft-clues": { type: "boolean", default: false },
    "bank-clues": { type: "boolean", default: false },
    "exclude-file": { type: "string", multiple: true, default: [] },
    "max-abbrevs": { type: "string" },
    "max-obscure": { type: "string" },
    "no-abbreviations": { type: "boolean", default: false },
    title: { type: "string" },
    author: { type: "string", default: "" },
    seed: { type: "string" },
    out: { type: "string", default: "puzzles" },
    help: { type: "boolean", default: false },
  },
});
if (opt.help) {
  console.log(HELP);
  process.exit(0);
}

// fileURLToPath, not URL.pathname: on Windows .pathname gives "/C:/...", which can't be opened.
const here = path.dirname(fileURLToPath(import.meta.url));
const EXCLUDE_FILE = path.join(here, "data", "exclude.txt");
const ADULT_FILE = path.join(here, "data", "adult-words.txt"); // family-friendly: never in grids
// Answers Claude found offensive or not real words when writing clues: never in grids.
const FLAGGED_FILE = path.join(here, "data", "claude-flagged.tsv");
const flaggedOut = () =>
  readList(FLAGGED_FILE).map((l) => l.split("\t")).filter(([, p]) => p === "OFFENSIVE" || p === "NOT_A_WORD").map(([w]) => w);
const readList = (f) =>
  fs.existsSync(f)
    ? fs.readFileSync(f, "utf8").split("\n").map((l) => l.trim().toUpperCase()).filter((l) => l && !l.startsWith("#"))
    : [];

const layoutFromFile = opt.layout ? parseLayout(fs.readFileSync(opt.layout, "utf8")) : null;
const size = layoutFromFile ? layoutFromFile.length : Number(opt.size);
if (!(size >= 3 && size <= 21)) fail("--size must be between 3 and 21");
const difficulty = opt.difficulty;
if (!["easy", "medium", "hard", "expert"].includes(difficulty)) fail("--difficulty must be easy, medium, hard or expert");
// 21x21: words up to 9 letters fill in seconds; longer ones make the search stall.
let maxWord = Number(opt["max-word"] ?? (size > 15 ? 9 : size >= 13 ? 10 : size));
const blackRatio = opt["black-ratio"] ? Number(opt["black-ratio"]) : defaultBlackRatio(size);
// Themed puzzles: theme answers fixed in symmetric rows, and required in the fill.
const themeEntries = opt["theme-entry"].map((phrase) => ({ phrase: phrase.trim(), answer: phrase.toUpperCase().replace(/[^A-Z]/g, "") }));
if (themeEntries.length) {
  if (layoutFromFile) fail("--theme-entry makes its own layout; leave out --layout");
  try {
    arrangeTheme(size, themeEntries.map((e) => e.answer));
  } catch (e) {
    fail(e.message);
  }
  opt.include.push(...themeEntries.map((e) => e.answer));
  // Other answers stay shorter than the theme answers, so only the theme rows can hold them.
  // (A short middle answer like GUMBO doesn't drag everything else down to 4 letters.)
  maxWord = Math.min(maxWord, Math.max(7, Math.min(...themeEntries.map((e) => e.answer.length)) - 1));
}
// Theme answers are phrases picked for the theme; they don't count toward the vocabulary rating.
const notTheme = (answer) => !themeEntries.some((e) => e.answer === answer);
function themedGrid(rng) {
  // Only layouts where every slot crossing a theme answer still has words that fit.
  return themedGridFor(size, rng, themeEntries.map((e) => e.answer), words, { blackRatio, maxWordLength: maxWord, minChoices: 10 });
}
const wantClues = !opt["no-clues"];
// Clues from the bank unless asked otherwise and Claude is available.
const useBank = wantClues && (opt["bank-clues"] || !process.env.ANTHROPIC_API_KEY);
let bank = null; // loaded on first use
const fillTime = size <= 7 ? 2000 : size <= 11 ? 4000 : size <= 15 ? 6000 : 15000;
const MAX_ATTEMPTS = opt["theme-entry"].length ? 200 : 60; // themed grids are tighter, so take more tries
const OBSCURE_TRIES = 15; // grids to try for few enough unfamiliar words before taking the best
const MAX_REVIEW_ROUNDS = 3;

const lex = new Lexicon();
// Familiarity scores, to keep very unfamiliar words to a few a puzzle.
const familiarity = new Map(
  fs.readFileSync(path.join(here, "data", "wordlist.txt"), "utf8").split("\n").filter(Boolean).map((l) => {
    const [w, sc] = l.split(";");
    return [w, sc === undefined ? 50 : Number(sc)];
  }),
);
// A word form counts as familiar as its base word (UGLIER as UGLY, CONNED as CON):
// plurals and tenses are rarer in text than the words themselves.
const familiar = (w) => Math.max(familiarity.get(w) ?? 50, familiarity.get(lex.lookup(w)?.inflectionOf ?? "") ?? 0);
const obscure = (w) => familiar(w) < OBSCURE_SCORE;
const maxObscure = opt["max-obscure"] !== undefined ? Number(opt["max-obscure"]) : MAX_OBSCURE[difficulty];
const words = new WordList(path.join(here, "data", "wordlist.txt"), {
  minScore: Number(opt["min-score"] ?? defaultMinScore(difficulty, size)),
  exclude: [
    ...readList(EXCLUDE_FILE),
    ...opt["exclude-file"].flatMap(readList), // e.g. the admins' list, from the puzzle worker
    ...readList(ADULT_FILE),
    ...flaggedOut(),
    ...(opt["no-abbreviations"] ? lex.abbreviations : []),
  ],
  // With bank clues, the filler prefers words with a hand-written clue, then
  // words with a common-phrase or abbreviation clue, and uses the rest only
  // when the grid needs them.
  penalties: withObscurePenalty(useBank ? cluePenalties() : new Map()),
});

let seed = opt.seed ? Number(opt.seed) : Math.floor(Math.random() * 2 ** 31);

for (let i = 0; i < Number(opt.count); i++) {
  const puzzleSeed = seed + i;
  await makePuzzle(puzzleSeed);
}

async function makePuzzle(puzzleSeed) {
  const rng = mulberry32(puzzleSeed);
  const banned = new Set(); // answers rejected in review, this puzzle only
  // Themed: the theme phrases' own words (SKI in SKI LIFT) don't also appear as answers.
  for (const e of themeEntries) for (const w of e.phrase.toUpperCase().split(/[^A-Z]+/)) if (w.length >= 3) banned.add(w);
  let result = null;
  let clues = new Map();

  for (let round = 1; round <= MAX_REVIEW_ROUNDS; round++) {
    result = fill(rng, banned);
    if (!result) {
      // In a batch, skip this one and keep going; a single puzzle is an error.
      const msg = `Couldn't fill a ${size}x${size} grid after ${MAX_ATTEMPTS} tries (seed ${puzzleSeed}). Try --min-score lower, --max-word lower, or fewer --include words.`;
      if (Number(opt.count) > 1) {
        log(msg + " Skipping.");
        return;
      }
      fail(msg);
    }
    const answers = result.slots.map((s) => s.answer);
    log(`Filled ${size}x${size} grid (seed ${puzzleSeed}): ${answers.join(" ")}`);
    log(describeRating(rateVocabulary(answers.filter(notTheme), lex)));
    if (!wantClues) {
      if (opt["draft-clues"]) clues = draftClues(result.slots);
      break;
    }
    if (useBank) {
      clues = bankClues(result.slots, rng);
      break;
    }

    log(`Writing clues with Claude (round ${round})...`);
    let out;
    try {
      out = await writeClues(result.slots, { difficulty, theme: opt.theme, lexicon: lex });
    } catch (e) {
      fail(`Clue step failed: ${e.message}\n(Set ANTHROPIC_API_KEY, or run with --no-clues.)`);
    }
    clues = out.clues;
    const flagged = result.slots.filter((s) => {
      const c = clues.get(slotId(s));
      return c.problem !== "none" && !opt.include.some((w) => w.toUpperCase() === s.answer);
    });
    if (!flagged.length) break;
    log(`Flagged: ${flagged.map((s) => `${s.answer} (${clues.get(slotId(s)).problem})`).join(", ")}`);
    // Offensive or non-words never come back; "obscure" depends on difficulty, so only for this puzzle.
    const permanent = flagged.filter((s) => clues.get(slotId(s)).problem !== "obscure").map((s) => s.answer);
    if (permanent.length) fs.appendFileSync(EXCLUDE_FILE, permanent.join("\n") + "\n");
    for (const s of flagged) banned.add(s.answer);
    if (round === MAX_REVIEW_ROUNDS) log("Keeping this fill; flagged answers are marked in the preview for you to fix.");
    else log("Re-filling without them...");
  }

  const title = opt.title ?? (opt.theme ? titleCase(opt.theme) : `${size}x${size} ${titleCase(difficulty)} #${puzzleSeed}`);
  const vocab = rateVocabulary(result.slots.map((s) => s.answer).filter(notTheme), lex);
  const ipuz = toIpuz(result.grid, clues, {
    vocabulary: vocab,
    title,
    author: opt.author,
    copyright: opt.author ? `© ${new Date().getFullYear()} ${opt.author}` : "",
    difficulty,
    theme: opt.theme,
    themeEntries,
    seed: puzzleSeed,
  });
  const dir = path.resolve(opt.out, `${new Date().toISOString().slice(0, 10)}-${size}x${size}-${difficulty}-${puzzleSeed}`);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "puzzle.ipuz"), JSON.stringify(ipuz, null, 2));
  fs.writeFileSync(
    path.join(dir, "puzzle.puz"),
    toPuz(result.grid, (s) => clues.get(slotId(s))?.clue ?? "", { title, author: opt.author, copyright: ipuz.copyright }),
  );
  fs.writeFileSync(path.join(dir, "preview.html"), previewHtml(ipuz));
  log(`Saved ${path.relative(process.cwd(), dir)}/ puzzle.ipuz, puzzle.puz, preview.html\n`);
}

// Fill the grid, aiming for the requested vocabulary difficulty: small grids
// are cheap, so try a few fills and keep the one whose rating is closest.
function fill(rng, banned) {
  const tries = size <= 9 ? 6 : 1;
  const want = LEVELS.indexOf(difficulty === "expert" ? "hard" : difficulty);
  let best = null;
  let bestGap = Infinity;
  for (let t = 0; t < tries; t++) {
    const res = fillOnce(rng, banned);
    if (!res) break;
    const gap = Math.abs(LEVELS.indexOf(rateVocabulary(res.slots.map((s) => s.answer).filter(notTheme), lex).rating) - want);
    if (gap < bestGap) [best, bestGap] = [res, gap];
    if (gap === 0) break;
  }
  return best;
}

function fillOnce(rng, banned) {
  // The grid with the fewest very unfamiliar words, if none gets under the cap.
  let best = null;
  let bestObscure = Infinity;
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    const layout = layoutFromFile ?? (themeEntries.length ? themedGrid(rng) : randomLayout(size, rng, { blackRatio, maxWordLength: maxWord }));
    if (!layout) continue;
    // Themed grids: many short tries on the same layout (each in a different
    // random order) beat one long one, which can sink its time into one bad
    // early choice. Plain grids get a new layout instead.
    const restarts = themeEntries.length ? 20 : 1;
    let res = null;
    for (let k = 0; k < restarts && !res; k++) {
      res = fillGrid(layout.map((row) => [...row]), words, {
        rng,
        include: opt.include,
        banned,
        timeLimitMs: fillTime / restarts,
        jitter: JITTER[difficulty],
        target: opt["target-score"] !== undefined ? Number(opt["target-score"]) : TARGET_SCORE[difficulty],
        lookahead: size > 15, // big grids need both to finish in time
        backjump: size > 15,
      });
    }
    if (!res) continue;
    // Too many abbreviations makes a puzzle feel cheap; try again.
    const abbrevs = res.slots.filter((s) => lex.isAbbreviation(s.answer)).length;
    const cap = opt["max-abbrevs"] !== undefined ? Number(opt["max-abbrevs"]) : Math.max(1, Math.round(res.slots.length / 10));
    if (abbrevs > cap) continue;
    // Likewise too many very unfamiliar words: a few is fine, more feels unfair.
    const nObscure = res.slots.filter((s) => obscure(s.answer)).length;
    if (nObscure <= maxObscure) return res;
    if (nObscure < bestObscure) [best, bestObscure] = [res, nObscure];
    if (attempt >= OBSCURE_TRIES && best) break; // good enough: settle for the best so far
  }
  if (best) log(`Kept a grid with ${bestObscure} very unfamiliar words (aim: ${maxObscure} or fewer).`);
  return best;
}

// The filler ranks very unfamiliar words lower, so they come in only when a
// grid needs them (and then at most a few: see fillOnce).
function withObscurePenalty(penalties) {
  for (const w of familiarity.keys()) if (obscure(w)) penalties.set(w, Math.max(penalties.get(w) ?? 0, 30));
  return penalties;
}

function cluePenalties() {
  bank ??= new ClueBank();
  const all = fs.readFileSync(path.join(here, "data", "wordlist.txt"), "utf8").split("\n").map((l) => l.split(";")[0]).filter(Boolean);
  const out = new Map();
  for (const w of all) {
    if (!bank.canClue(w)) out.set(w, 35);
    else if (bank.onlyCategory(w)) out.set(w, 40); // only a "Kind of ..." clue: avoid (one a puzzle at most gets one)
    else if (!bank.hasWritten(w)) out.set(w, 18);
  }
  return out;
}

// Clues from the clue bank, suited to the puzzle's level; dictionary drafts
// for any answer the bank doesn't have yet.
function bankClues(slots, rng = Math.random) {
  bank ??= new ClueBank();
  const picked = bank.cluesFor(slots.map((s) => ({ answer: s.answer, id: slotId(s) })), difficulty, rng);
  const missing = slots.filter((s) => !picked.has(slotId(s)));
  const drafts = missing.length ? draftClues(missing) : new Map();
  const out = new Map();
  for (const s of slots) {
    const id = slotId(s);
    const b = picked.get(id);
    if (b) out.set(id, { clue: b.clue, alternates: [...b.alternates, `Starts with ${s.answer[0]}`], problem: "none", clueDifficulty: b.clueDifficulty });
    else out.set(id, drafts.get(id));
  }
  log(`Clues from the clue bank: ${slots.length - missing.length} of ${slots.length}${missing.length ? ` (dictionary drafts for ${missing.map((s) => s.answer).join(", ")})` : ""}`);
  return out;
}

// Rough clues from dictionary definitions, so the app has something to show
// during development. Marked "draft" so they're never mistaken for real clues.
function draftClues(slots) {
  const out = new Map();
  for (const s of slots) {
    const e = lex.lookup(s.answer);
    let clue = "(clue needed)";
    const alternates = [];
    if (lex.isAbbreviation(s.answer)) clue = `Abbr. (${s.answer.length})`;
    if (e?.definitions?.length) {
      const base = e.inflectionOf ?? s.answer;
      const tidy = (def) => {
        let c = def.replace(new RegExp(`\\b${base}\\w*`, "gi"), "___").replace(/;.*/, "");
        c = c.charAt(0).toUpperCase() + c.slice(1);
        return e.inflectionOf ? `${c} (form of ${"_".repeat(e.inflectionOf.length)})` : c;
      };
      const defs = [...e.definitions].sort((a, b) => new RegExp(base, "i").test(a) - new RegExp(base, "i").test(b));
      clue = tidy(defs[0]);
      alternates.push(...defs.slice(1, 3).map(tidy));
    }
    // A last-resort hint: the first letter.
    alternates.push(`Starts with ${s.answer[0]}`);
    // Draft clues get the puzzle's level as their difficulty.
    const clueDifficulty = { easy: 1, medium: 2, hard: 3, expert: 3 }[difficulty];
    out.set(slotId(s), { clue, alternates, problem: "none", draft: true, clueDifficulty });
  }
  return out;
}

function mulberry32(a) {
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function titleCase(s) {
  return s.replace(/\b\w/g, (c) => c.toUpperCase());
}

function log(msg) {
  console.log(msg);
}

function fail(msg) {
  console.error(msg);
  process.exit(1);
}
