// Builds data/clue-bank.tsv: several clues per answer, each rated easy (1),
// medium (2) or hard (3), from
//   - data/curated-clues.tsv (hand-written, used first), and
//   - Open English WordNet 2024 (CC BY 4.0, https://github.com/globalwordnet/english-wordnet):
//       synonyms        BIG -> "Large"                      (medium; hard for rarer senses)
//       definitions     OAK -> "Hard durable wood of any oak" (easy; medium for 2nd sense)
//       fill-in-blanks  ABLE -> "She was ___ to program her computer" (easy)
//       categories      OAK -> "Kind of tree"                (medium)
//
// Usage: node scripts/build-clue-bank.mjs <english-wordnet-2024.xml[.gz]>

import fs from "node:fs";
import zlib from "node:zlib";
import readline from "node:readline";
import { Lexicon } from "../src/lexicon.js";
import { givesAway as givesPartAway, thinBlank } from "../src/cluebank.js";

const file = process.argv[2];
if (!file) {
  console.error("Usage: node scripts/build-clue-bank.mjs <english-wordnet-2024.xml[.gz]>");
  process.exit(1);
}
const data = (name) => new URL(`../data/${name}`, import.meta.url);
const MAX_PER_ANSWER = 8;

const lex = new Lexicon();
const blocked = new Set(
  fs.readFileSync(data("blocklist.txt"), "utf8").split("\n").map((l) => l.trim().toUpperCase()).filter((l) => l && !l.startsWith("#")),
);
const answers = fs.readFileSync(data("wordlist.txt"), "utf8").split("\n").filter(Boolean).map((l) => l.split(";")[0]);

// ------------------------------------------------------------------ read WordNet

const unescape = (s) => s.replace(/&apos;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
const entries = new Map(); // entry id -> { lemma, pos, synsets[] }
const synsets = new Map(); // synset id -> { pos, members[], definition, examples[], hypernyms[] }
{
  const input = fs.createReadStream(file).pipe(file.endsWith(".gz") ? zlib.createGunzip() : new (await import("node:stream")).PassThrough());
  const rl = readline.createInterface({ input, crlfDelay: Infinity });
  let entry = null;
  let synset = null;
  for await (const line of rl) {
    let m;
    if ((m = line.match(/<LexicalEntry id="([^"]+)"/))) entry = { id: m[1], lemma: null, pos: null, synsets: [] };
    else if (entry && (m = line.match(/<Lemma writtenForm="([^"]+)" partOfSpeech="(\w)"/))) {
      entry.lemma = unescape(m[1]);
      entry.pos = m[2] === "s" ? "a" : m[2];
    } else if (entry && (m = line.match(/<Sense [^>]*synset="([^"]+)"/))) entry.synsets.push(m[1]);
    else if (entry && line.includes("</LexicalEntry>")) {
      entries.set(entry.id, entry);
      entry = null;
    } else if ((m = line.match(/<Synset id="([^"]+)"[^>]*members="([^"]+)" partOfSpeech="(\w)"/))) {
      synset = { id: m[1], members: m[2].split(" "), pos: m[3] === "s" ? "a" : m[3], definition: "", examples: [], hypernyms: [] };
    } else if (synset && (m = line.match(/<Definition>(.*)<\/Definition>/))) synset.definition ||= unescape(m[1]);
    else if (synset && (m = line.match(/<Example[^>]*>(.*)<\/Example>/))) synset.examples.push(unescape(m[1]).replace(/^"|"$/g, ""));
    else if (synset && (m = line.match(/relType="(hypernym|instance_hypernym)" target="([^"]+)"/))) synset.hypernyms.push(m[2]);
    else if (synset && line.includes("</Synset>")) {
      synsets.set(synset.id, synset);
      synset = null;
    }
  }
}
// Grid form ("ice cream" -> ICECREAM) -> entries, most common first as WordNet lists them.
const byKey = new Map();
for (const e of entries.values()) {
  if (!e.lemma) continue;
  const key = e.lemma.toUpperCase().replace(/[^A-Z]/g, "");
  if (!byKey.has(key)) byKey.set(key, []);
  byKey.get(key).push(e);
}
const lemmaOf = (entryId) => entries.get(entryId)?.lemma;
console.log(`WordNet: ${entries.size} words, ${synsets.size} meanings`);

// ------------------------------------------------------------------ helpers

const zipf = (text) => lex.freq.get(text.toUpperCase().replace(/[^A-Z]/g, "")) ?? lex.phraseFreq.get(text.toUpperCase().replace(/[^A-Z]/g, "")) ?? 0;
const stem = (w) => w.toUpperCase().replace(/[^A-Z]/g, "").slice(0, Math.max(4, Math.min(5, w.length - 1)));
/** Would this clue give the answer away (it contains the answer, or a word sharing its stem)? */
function givesAway(clue, answer, base) {
  const words = clue.toUpperCase().replace(/[^A-Z ]/g, " ").split(/\s+/).filter(Boolean);
  const joined = words.join("");
  for (const a of [answer, base].filter(Boolean)) {
    if (a.length >= 3 && joined.includes(a)) return true;
    if (words.some((w) => w.length >= 4 && (stem(w) === stem(a) || a.startsWith(w) || w.startsWith(a.slice(0, Math.max(4, a.length - 2)))))) return true;
  }
  return false;
}
// Family-friendly. Answers: left out of grids if their main meaning is explicit,
// a slur, bodily or about drugs (or two of their top meanings are explicit).
// Clues: dropped if they use any of those words or other sensitive ones
// (COKE keeps "Carbon fuel..." but not "Street names for cocaine").
const EXPLICIT = /\b(sexual (?:intercourse|activity|arousal|desire|acts?|partners?|relations)|sexually (?:arous\w*|explicit|active|provocative)|genital|genitals|genitalia|penis|vagina|vulva|testicles?|scrotum|porn\w*|erotic\w*|orgasm\w*|intercourse|copulat\w*|masturbat\w*|prostitut\w*|whore\w*|brothel|obscene|lewd|fornicat\w*|rape|raped|rapist)\b/i;
const MAIN_ADULT = /\b(offensive (?:term|name|word)|derogatory|disparaging|vulgar|reproductive (?:gland|organ)s?|anus|rectum|feces|excrement|urine|urinat\w*|cocaine|heroin|marijuana|cannabis|hashish|illicit|psychoactive|hallucinogen\w*|amphetamines?|narcotics?|condoms?|contraceptives?|slut\w*)\b/i;
const CLUE_ONLY = /\b(sex|sexual|sexually|breasts?|nipples?|nude|naked|anal|buttocks|drunk\w*|intoxicat\w*|suicide|stimulant|adultery|slang|street names?|offensive)\b/i;
const ADULT = MAIN_ADULT;
const unsafe = (clue) => EXPLICIT.test(clue) || MAIN_ADULT.test(clue) || CLUE_ONLY.test(clue) || clue.toUpperCase().replace(/[^A-Z ]/g, " ").split(/\s+/).some((w) => blocked.has(w));
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const letters = (s) => s.toUpperCase().replace(/[^A-Z]/g, "");
/** Is `short` a shortening of `long` (ORE of OREGON, APR of APRIL, ERA of EARNED RUN AVERAGE)? */
function shortens(short, long) {
  if (long.split(/\s+/)[0].toUpperCase() === short) return false; // ARNO and "Arno River" are the same name
  const l = letters(long);
  if (l.length < short.length + 2 || l[0] !== short[0]) return false;
  let i = 0;
  for (const ch of l) if (ch === short[i]) i++;
  return i === short.length;
}

/** Crossword style for a definition: no leading article, one clause, not too long. */
function tidyDefinition(def, part = 0) {
  let c = (def.replace(/\s*\([^)]*\)/g, "").split(";")[part] ?? "").trim();
  c = c.replace(/^(a|an|the)\s+/i, "");
  if (c.length > 70) {
    // Cut at the last natural break that leaves a useful clue.
    let cut = -1;
    for (const sep of [", ", " or ", " and ", " that ", " which ", " especially "]) {
      for (let i = c.indexOf(sep); i !== -1 && i <= 70; i = c.indexOf(sep, i + 1)) if (i >= 20 && i > cut) cut = i;
    }
    if (cut < 0) return null;
    c = c.slice(0, cut);
  }
  c = c.replace(/[\s,;:]+$/, "");
  return c.length >= 4 ? cap(c) : null;
}

/** Simple plural for a synonym/category used to clue a plural answer. */
function pluralize(w) {
  if (/\s/.test(w)) return null;
  if (/(s|x|z|ch|sh)$/i.test(w)) return w + "es";
  if (/[^aeiou]y$/i.test(w)) return w.slice(0, -1) + "ies";
  return w + "s";
}

/** Put a synonym into the same form as the answer (PARTIES, CARRIED, DOING). */
function inflect(word, kind) {
  if (/\s/.test(word)) return null;
  const w = word.toLowerCase();
  if (kind === "s") return pluralize(w);
  if (kind === "ed" && /ee$/.test(w)) return null; // see -> "seed" is a different word
  if (kind === "ed") return /e$/.test(w) ? w + "d" : /[^aeiou]y$/.test(w) ? w.slice(0, -1) + "ied" : w + "ed";
  if (kind === "ing") return /[^e]e$/.test(w) ? w.slice(0, -1) + "ing" : w + "ing";
  return null;
}
/** Which form is this answer of its base word? */
function formKind(answer, base) {
  if (!base) return null;
  if (/S$/.test(answer) && !/S$/.test(base)) return "s";
  if (/ING$/.test(answer)) return "ing";
  if (/ED$/.test(answer)) return "ed";
  return null;
}

/** "She was able to swim" -> "She was ___ to swim" when the answer appears exactly once. */
function blank(example, answer) {
  const letters = answer.split("").join("[\\s-]?");
  const re = new RegExp(`\\b${letters}\\b`, "gi");
  const hits = example.match(re);
  if (!hits || hits.length !== 1) return null;
  const c = example.replace(re, "___").trim();
  // Short phrases make classic clues ("___ eclipse"); need at least one other word.
  if (c.length < 8 || c.length > 80 || !/[a-z]{2,}/i.test(c.replace("___", ""))) return null;
  return `"${cap(c)}"`;
}

// ------------------------------------------------------------------ build

const bank = new Map(); // ANSWER -> [{ clue, difficulty, source, score }]
function add(answer, clue, difficulty, source, score) {
  if (!clue || unsafe(clue)) return;
  // No give-aways ("Kind of plate" for NAMEPLATE) or bare blanks ("___ area").
  if (givesPartAway(answer, clue, source) || thinBlank(clue, source)) return;
  // Clues for abbreviations must say so.
  if (source !== "curated" && lex.isAbbreviation(answer) && !/abbr|for short/i.test(clue)) clue = `${clue} (Abbr.)`;
  const list = bank.get(answer) ?? [];
  if (list.some((c) => c.clue.toLowerCase() === clue.toLowerCase())) return;
  list.push({ clue, difficulty, source, score });
  bank.set(answer, list);
}

// Hand-written clues come first, then Claude's (scripts/write-clues.mjs).
let curated = 0;
if (fs.existsSync(data("curated-clues.tsv"))) {
  for (const line of fs.readFileSync(data("curated-clues.tsv"), "utf8").split("\n")) {
    if (!line.trim() || line.startsWith("#")) continue;
    const [answer, difficulty, clue] = line.split("\t");
    if (!answer || !clue) continue;
    add(answer.trim().toUpperCase(), clue.trim(), Number(difficulty), "curated", 100);
    curated++;
  }
}

let byClaude = 0;
if (fs.existsSync(data("claude-clues.tsv"))) {
  for (const line of fs.readFileSync(data("claude-clues.tsv"), "utf8").split("\n")) {
    if (!line.trim() || line.startsWith("#")) continue;
    const [answer, difficulty, clue] = line.split("\t");
    if (!answer || !clue) continue;
    const d = { e: 1, m: 2, h: 3 }[difficulty?.trim()] ?? Number(difficulty); // 1/2/3 (or e/m/h)
    if (![1, 2, 3].includes(d)) continue;
    add(answer.trim().toUpperCase(), clue.trim(), d, "claude", 95);
    byClaude++;
  }
}

const adultAnswers = [];
for (const answer of answers) {
  if (blocked.has(answer)) continue;
  {
    const key = byKey.get(answer) ?? byKey.get(lex.lookup(answer)?.inflectionOf ?? "") ?? [];
    const top = (key[0]?.synsets ?? []).slice(0, 3).map((sid) => synsets.get(sid)?.definition ?? "");
    const main = top[0] ?? "";
    const spelled = (key[0]?.lemma ?? answer).toLowerCase();
    if (EXPLICIT.test(spelled) || EXPLICIT.test(main) || ADULT.test(main) || top.filter((d) => EXPLICIT.test(d)).length >= 2) {
      adultAnswers.push(answer);
      continue;
    }
  }
  const info = lex.lookup(answer);
  const base = info?.inflectionOf ?? null;
  const own = byKey.get(answer) ?? [];
  const kind = formKind(answer, base);
  const plural = kind === "s";
  // Nouns for plurals; verbs for -ED/-ING (and -S for verbs too).
  const baseEntries = base && kind ? (byKey.get(base) ?? []).filter((e) => (kind === "s" ? e.pos === "n" || e.pos === "v" : e.pos === "v")) : [];

  // Clues for the word itself, or (for forms like PARTIES, CARRIED) its base
  // word's synonyms put into the same form.
  const sources = own.length ? own.map((e) => ({ e, form: null })) : baseEntries.map((e) => ({ e, form: kind }));
  for (const { e, form } of sources) {
    const pl = form === "s" && e.pos === "n";
    e.synsets.slice(0, 4).forEach((sid, i) => {
      const s = synsets.get(sid);
      if (!s) return;
      // A meaning where this answer is a short form (ORE = Oregon) needs a clue
      // that says so; those come from the hand-written set instead.
      // (Only entries written like abbreviations: "Ore.", "Apr", "ERA"; not "medal" vs "medallion".)
      const expansion = /[.]|^[A-Z]/.test(e.lemma) ? s.members.map(lemmaOf).find((l) => l && shortens(answer, l)) : null;
      if (expansion) {
        // Its full name makes the easy clue: "National Aeronautics and Space Administration, for short".
        if (!unsafe(s.definition) && expansion.length <= 60 && !givesAway(expansion, answer, base)) add(answer, `${cap(expansion)}, for short`, i === 0 ? 1 : 2, "wordnet-abbreviation", 55 - i * 10);
        if (!unsafe(s.definition) && i === 0) {
          const d = tidyDefinition(s.definition);
          if (d && !givesAway(d, answer, base)) add(answer, `${d} (Abbr.)`, 2, "wordnet-definition", 35);
        }
        return;
      }
      // No clues at all from an adult or drug meaning (COKE: "Blow", "Snow").
      if (unsafe(s.definition)) return;
      // Synonyms: the most familiar other words for this meaning.
      const syns = s.members
        .map(lemmaOf)
        .filter((l) => l && l.toLowerCase() !== e.lemma.toLowerCase() && l.split(" ").length <= 2 && l.length <= 20)
        // In the answer's form, and only if that form is a real, common word.
        .map((l) => (form ? inflect(l, form) : l))
        .filter((l) => l && !givesAway(l, answer, base) && zipf(l) >= (form ? 2.8 : 2.5))
        .sort((a, b) => zipf(b) - zipf(a))
        .slice(0, 2);
      // Synonyms are the main clues. A common word for the main meaning is easy
      // (ARROGANCE: "Pride"); a less common one medium; other meanings hard.
      for (const syn of syns) {
        const d = i === 0 ? (zipf(syn) >= 4 ? 1 : 2) : i === 1 && zipf(syn) >= 4.5 ? 2 : 3;
        add(answer, cap(syn), d, "wordnet-synonym", 60 - i * 10 + zipf(syn));
      }
      // Definitions: the main meaning is the easiest clue.
      if (!form && i < 2) {
        // The first part of the definition, or the next if that gives the answer away.
        const parts = s.definition.split(";").length;
        const d = Array.from({ length: Math.min(parts, 3) }, (_, k) => tidyDefinition(s.definition, k)).find((x) => x && !givesAway(x, answer, base));
        if (d && !givesAway(d, answer, base)) add(answer, d, i === 0 ? 1 : 2, "wordnet-definition", 50 - i * 15);
      }
      // Category: "Kind of tree".
      if (i === 0 && s.pos === "n" && (!form || pl)) {
        const hyper = synsets.get(s.hypernyms[0]);
        const h = hyper && lemmaOf(hyper.members[0]);
        if (h && h.split(" ").length <= 2 && !givesAway(h, answer, base) && zipf(h) >= 3) {
          add(answer, pl ? `Kinds of ${pluralize(h) ?? h}` : `Kind of ${h}`, 2, "wordnet-category", 40);
        }
      }
    });
  }
}

// Fill in the blank, only from common two-word phrases (WordNet entries that are
// frequent in US books): ICE CREAM gives ICE "___ cream" and CREAM "Ice ___".
// No example sentences: players found them clunky.
const answerSet = new Set(answers);
let phraseBlanks = 0;
for (const e of entries.values()) {
  const parts = (e.lemma ?? "").split(" ");
  if (parts.length !== 2 || !parts.every((p) => /^[a-z]{2,}$/i.test(p))) continue;
  const pz = lex.phraseFreq.get(letters(e.lemma)) ?? 0;
  if (pz < 2.2) continue;
  if (unsafe(e.lemma) || unsafe(synsets.get(e.synsets[0])?.definition ?? "")) continue;
  const difficulty = pz >= 3.5 ? 1 : pz >= 2.7 ? 2 : 3;
  for (const [k, part] of parts.entries()) {
    const answer = part.toUpperCase();
    if (answer.length < 3 || !answerSet.has(answer) || blocked.has(answer) || adultAnswers.includes(answer)) continue;
    const other = parts[1 - k];
    if (givesAway(other, answer, null)) continue;
    const clue = k === 0 ? `___ ${other.toLowerCase()}` : `${cap(other.toLowerCase())} ___`;
    add(answer, clue, difficulty, "phrase-blank", 48 + pz);
    phraseBlanks++;
  }
}
console.log(`${phraseBlanks} fill-in-the-blanks from common phrases.`);

// Word forms with no proper clue borrow their base word's: MEAL "Supper" ->
// MEALS "Suppers", "Kind of tree" -> "Kinds of trees" (only real, common forms).
const proper = (a) => (bank.get(a) ?? []).some((c) => c.source !== "wordnet-definition");
let borrowed = 0;
for (const answer of answers) {
  if (blocked.has(answer) || adultAnswers.includes(answer) || proper(answer)) continue;
  const base = lex.lookup(answer)?.inflectionOf;
  const kind = formKind(answer, base);
  if (!base || !kind) continue;
  for (const c of bank.get(base) ?? []) {
    if (c.source === "wordnet-definition" || /abbr|for short/i.test(c.clue)) continue;
    let f = null;
    const kindOf = c.clue.match(/^Kind of (.+)$/);
    if (kindOf && kind === "s") f = pluralize(kindOf[1]) && `Kinds of ${pluralize(kindOf[1])}`;
    else if (/^[A-Za-z]+$/.test(c.clue)) {
      const w = inflect(c.clue, kind);
      if (w && zipf(w) >= 1.5) f = cap(w); // any real form (made-up ones like "runned" never appear)
    }
    if (f && !givesAway(f, answer, base)) {
      add(answer, f, c.difficulty, "derived", c.score - 5);
      borrowed++;
    }
  }
}
console.log(`${borrowed} clues borrowed from base words for word forms.`);

// What players and admins taught us (scripts/export-clue-feedback.mjs): new
// ratings, and rewritten clues replacing the old wording.
let fed = 0;
if (fs.existsSync(data("clue-feedback.tsv"))) {
  for (const line of fs.readFileSync(data("clue-feedback.tsv"), "utf8").split("\n")) {
    if (!line.trim() || line.startsWith("#")) continue;
    const [answer, oldClue, difficulty, newClue] = line.split("\t");
    const list = bank.get(answer);
    if (!list) continue;
    const i = list.findIndex((c) => c.clue === oldClue);
    if (newClue) {
      if (i >= 0) list.splice(i, 1);
      add(answer, newClue, Number(difficulty) || 2, "curated", 100);
    } else if (i >= 0 && difficulty) list[i].difficulty = Number(difficulty);
    fed++;
  }
}
if (fed) console.log(`${fed} clue updates from players and admins applied.`);

// Keep the best few per answer, with a spread of difficulties where possible.
let total = 0;
const lines = [
  "# Clue bank: ANSWER, difficulty (1 easy, 2 medium, 3 hard), source, clue.",
  "# Built by scripts/build-clue-bank.mjs from data/curated-clues.tsv (hand-written) and",
  "# Open English WordNet 2024 (CC BY 4.0, https://github.com/globalwordnet/english-wordnet).",
];
for (const answer of [...bank.keys()].sort()) {
  const list = bank.get(answer).sort((a, b) => b.score - a.score);
  // Definitions are only hints (players don't like them as the clue): keep two.
  const main = list.filter((c) => c.source !== "wordnet-definition");
  const defs = list.filter((c) => c.source === "wordnet-definition").slice(0, 2);
  const keep = [];
  for (const d of [1, 2, 3]) {
    const best = main.find((c) => c.difficulty === d);
    if (best) keep.push(best);
  }
  // Every written clue (hand-written or Claude's) is kept, so common answers get
  // variety; generated filler only tops the list up to MAX_PER_ANSWER.
  for (const c of main) if (!keep.includes(c) && (c.source === "curated" || c.source === "claude")) keep.push(c);
  for (const c of main) if (keep.length < MAX_PER_ANSWER - defs.length && !keep.includes(c)) keep.push(c);
  keep.push(...defs);
  for (const c of keep.sort((a, b) => b.score - a.score)) {
    lines.push(`${answer}\t${c.difficulty}\t${c.source}\t${c.clue.replace(/\s+/g, " ")}`);
    total++;
  }
}
fs.writeFileSync(data("clue-bank.tsv"), lines.join("\n") + "\n");
fs.writeFileSync(
  data("adult-words.txt"),
  "# Made by scripts/build-clue-bank.mjs: answers whose main meanings are adult, bodily or drug-related.\n" +
    "# The generator leaves these out of grids (family-friendly). Edit the rules in the script, not this file.\n" +
    adultAnswers.sort().join("\n") + "\n",
);
console.log(`${adultAnswers.length} answers marked adult (left out of grids).`);
const covered = bank.size;
console.log(`Wrote ${total} clues for ${covered} of ${answers.length} answers (${Math.round((100 * covered) / answers.length)}%), ${curated} hand-written, ${byClaude} by Claude.`);
