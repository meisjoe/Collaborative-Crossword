// Has Claude write original, descriptive crossword clues for the word list,
// once, into data/claude-clues.tsv (then rebuild the clue bank). Six clues per
// answer, two each easy, medium, hard, so a word that comes back can get a fresh one. Uses the Message Batches API (half price, results
// usually within the hour).
//
//   node scripts/write-clues.mjs --sample 300     # try a few hundred, see clues + cost
//   node scripts/write-clues.mjs --all            # everything not written yet
//   node scripts/write-clues.mjs --resume         # pick up a batch that was submitted
//
// Options: --min-score N (default 16: every word a puzzle might use),
//          --model ID (default claude-opus-5-5), --effort low|medium|high (default medium),
//          --per-request N (answers per request, default 80).
// Needs ANTHROPIC_API_KEY (or another Anthropic credential).

import fs from "node:fs";
import { parseArgs } from "node:util";
import Anthropic from "@anthropic-ai/sdk";
import { Lexicon } from "../src/lexicon.js";

const { values: opt } = parseArgs({
  options: {
    sample: { type: "string" },
    all: { type: "boolean", default: false },
    resume: { type: "boolean", default: false },
    "min-score": { type: "string", default: "16" },
    model: { type: "string", default: "claude-opus-5-5" },
    effort: { type: "string", default: "medium" },
    "per-request": { type: "string", default: "80" },
  },
});
const data = (name) => new URL(`../data/${name}`, import.meta.url);
const OUT = data("claude-clues.tsv");
const FLAGGED = data("claude-flagged.tsv");
const STATE = data(".write-clues-state.json");

const MIN_WORDS = 2;
const SYSTEM = `You write clues for American-style crossword puzzles in a family-friendly app.

For each answer, write six ORIGINAL clues, two at each level (easy, easy2, medium, medium2, hard, hard2), each pair taking different angles so a word that comes back feels fresh:
- easy: a plain, friendly description most adults would get. Examples of the style: OAK "Tree that grows from an acorn", ARIA "Opera solo", EEL "Slippery swimmer".
- medium: a crisper or less obvious angle. Examples: OAK "Sturdy hardwood", ARIA "Diva's showpiece", EEL "Sushi bar order".
- hard: a clever angle, light misdirection, or a less familiar meaning; end with "?" when it's wordplay. Examples: OAK "Mighty one from a little nut?", ARIA "Air in an opera house", EEL "Electric swimmer".

Rules:
- Describe the answer the way a newspaper crossword clue does: every clue is at least two words. Never a one-word synonym (not "Kind" for ILK, but "Of that ___ (that sort)"), and never a dictionary definition. Keep clues short: usually 2 to 7 words, never more than 60 characters.
- Write every clue yourself in your own words. Never reproduce a clue you remember from a published puzzle (New York Times or any other); if a familiar clue comes to mind, write a different one.
- Never use the answer, or a word sharing its root, in the clue.
- Match the answer's form: plural answers get plural clues, past tense gets past tense, and so on.
- Answers marked [abbreviation] are abbreviations; their clues must signal it ("Abbr.", "for short", "briefly", or an abbreviated word in the clue).
- Answers shown with a space (ICE CREAM) are phrases written without the space in the grid; clue the phrase.
- Use a fill-in-the-blank only for a phrase or title nearly everyone knows ("Baking ___", "Rio ___", "State of the ___"), never a made-up sentence or a vague pairing like "___ area".
- Never write "Kind of ...", "Type of ..." or "Sort of ..." clues: describe the thing instead.
- Now and then (about one clue in six, where it fits naturally) nod to well-known, family-friendly films, books, shows or games: Harry Potter, The Lord of the Rings, Disney and Pixar films, Star Wars, Marvel, Pokemon, classic fairy tales. Use simple facts anyone who knows them would get (a character, a place, a famous object), nothing obscure. Never quote dialogue or song lyrics.
- Family-friendly: nothing sexual, crude, drug-related or hateful; avoid divisive politics and tragedies.
- Proper names: use well-known, neutral facts.
- The dictionary senses given are only to tell you which meanings exist; don't copy their wording.
- If an answer can't be clued well for a general audience, set "problem" to "obscure" (too unfamiliar), "offensive", or "not_a_word", and still give your best clues. Otherwise "problem" is "none".`;

const SCHEMA = {
  type: "object",
  properties: {
    clues: {
      type: "array",
      items: {
        type: "object",
        properties: {
          answer: { type: "string" },
          easy: { type: "string" },
          easy2: { type: "string" },
          medium: { type: "string" },
          medium2: { type: "string" },
          hard: { type: "string" },
          hard2: { type: "string" },
          problem: { type: "string", enum: ["none", "obscure", "offensive", "not_a_word"] },
        },
        required: ["answer", "easy", "easy2", "medium", "medium2", "hard", "hard2", "problem"],
        additionalProperties: false,
      },
    },
  },
  required: ["clues"],
  additionalProperties: false,
};

const client = new Anthropic();
const lex = new Lexicon();
const readLines = (f) => (fs.existsSync(f) ? fs.readFileSync(f, "utf8").split("\n").filter((l) => l && !l.startsWith("#")) : []);

/** How an answer is shown to Claude: the phrase, part of speech, a few senses. */
function describe(answer) {
  const e = lex.lookup(answer);
  const shown = e?.phrase ? e.phrase.toUpperCase() : answer;
  const parts = [shown];
  if (e?.inflectionOf) parts.push(`(form of ${e.inflectionOf})`);
  if (e?.pos?.length) parts.push(e.pos.join("/"));
  if (lex.isAbbreviation(answer)) parts.push("[abbreviation]");
  if (e?.definitions?.length) parts.push(`senses: ${e.definitions.slice(0, 3).join(" | ")}`);
  return parts.join(" - ");
}

function pickAnswers() {
  const min = Number(opt["min-score"]);
  const skip = new Set([
    ...readLines(data("adult-words.txt")),
    ...readLines(data("blocklist.txt")).map((w) => w.toUpperCase()),
    ...readLines(OUT).map((l) => l.split("\t")[0]),
    ...readLines(FLAGGED).map((l) => l.split("\t")[0]),
  ]);
  return readLines(data("wordlist.txt"))
    .map((l) => l.split(";"))
    .filter(([w, s]) => Number(s) >= min && !skip.has(w))
    .map(([w]) => w); // most familiar first
}

async function submit(answers) {
  const per = Number(opt["per-request"]);
  const requests = [];
  for (let i = 0; i < answers.length; i += per) {
    const chunk = answers.slice(i, i + per);
    requests.push({
      custom_id: `clues-${i / per}`,
      params: {
        model: opt.model,
        max_tokens: 32000,
        output_config: { effort: opt.effort, format: { type: "json_schema", schema: SCHEMA } },
        system: [{ type: "text", text: SYSTEM, cache_control: { type: "ephemeral" } }],
        messages: [{ role: "user", content: `Write clues for these ${chunk.length} answers:\n\n${chunk.map(describe).join("\n")}` }],
      },
    });
  }
  const batch = await client.messages.batches.create({ requests });
  fs.writeFileSync(STATE, JSON.stringify({ batchId: batch.id, answers, model: opt.model, submittedAt: new Date().toISOString() }, null, 2));
  console.log(`Submitted batch ${batch.id}: ${answers.length} answers in ${requests.length} requests (model ${opt.model}, effort ${opt.effort}).`);
  return batch.id;
}

async function wait(batchId) {
  for (;;) {
    const b = await client.messages.batches.retrieve(batchId);
    const c = b.request_counts;
    console.log(`${new Date().toISOString().slice(11, 19)} ${b.processing_status}: ${c.succeeded} done, ${c.processing} working, ${c.errored} errors`);
    if (b.processing_status === "ended") return b;
    await new Promise((r) => setTimeout(r, 30_000));
  }
}

const letters = (s) => s.toUpperCase().replace(/[^A-Z]/g, "");
/** Drop clues that contain the answer or run long. */
function usable(clue, answer) {
  if (!clue || clue.length > 60 || clue.split(/\s+/).length < MIN_WORDS) return false;
  if (answer.length >= 3 && letters(clue).includes(answer)) return false;
  if (/^(kinds?|types?|sorts?) of /i.test(clue)) return false; // describe it instead
  return true;
}

async function collect(batchId) {
  const out = [];
  const flagged = [];
  let input = 0, output = 0, cached = 0, failed = 0;
  for await (const r of await client.messages.batches.results(batchId)) {
    if (r.result.type !== "succeeded") {
      failed++;
      console.log(`${r.custom_id}: ${r.result.type}${r.result.type === "errored" ? ` (${r.result.error?.error?.message ?? r.result.error?.type})` : ""}`);
      continue;
    }
    const msg = r.result.message;
    input += msg.usage.input_tokens;
    cached += msg.usage.cache_read_input_tokens ?? 0;
    output += msg.usage.output_tokens;
    if (msg.stop_reason === "refusal" || msg.stop_reason === "max_tokens") {
      failed++;
      console.log(`${r.custom_id}: stopped (${msg.stop_reason})`);
      continue;
    }
    const text = msg.content.find((b) => b.type === "text")?.text ?? "";
    let parsed;
    try {
      parsed = JSON.parse(text);
    } catch {
      failed++;
      console.log(`${r.custom_id}: unreadable output`);
      continue;
    }
    for (const c of parsed.clues ?? []) {
      const answer = letters(c.answer);
      if (c.problem && c.problem !== "none") flagged.push(`${answer}\t${c.problem}`);
      for (const [d, clue] of [[1, c.easy], [1, c.easy2], [2, c.medium], [2, c.medium2], [3, c.hard], [3, c.hard2]]) {
        const t = (clue ?? "").trim().replace(/\s+/g, " ");
        if (usable(t, answer)) out.push(`${answer}\t${d}\t${t}`);
      }
    }
  }
  if (!fs.existsSync(OUT)) fs.writeFileSync(OUT, "# Original clues written by Claude (scripts/write-clues.mjs): ANSWER, difficulty (1 easy, 2 medium, 3 hard), clue.\n");
  fs.appendFileSync(OUT, out.join("\n") + (out.length ? "\n" : ""));
  if (flagged.length) {
    if (!fs.existsSync(FLAGGED)) fs.writeFileSync(FLAGGED, "# Answers Claude found hard to clue for a general audience: ANSWER, problem.\n");
    fs.appendFileSync(FLAGGED, flagged.join("\n") + "\n");
  }
  fs.rmSync(STATE, { force: true });
  console.log(`Wrote ${out.length} clues; ${flagged.length} answers flagged; ${failed} requests failed (re-run to retry them).`);
  console.log(`Tokens: ${input} input (+${cached} cached), ${output} output.`);
  return { input, output, cached };
}

let batchId;
if (opt.resume) {
  if (!fs.existsSync(STATE)) throw new Error("Nothing to resume.");
  batchId = JSON.parse(fs.readFileSync(STATE, "utf8")).batchId;
} else {
  if (fs.existsSync(STATE)) throw new Error(`A batch is already waiting (${STATE.pathname}); use --resume.`);
  let answers = pickAnswers();
  if (opt.sample) answers = answers.filter((_, i) => i % Math.max(1, Math.floor(answers.length / Number(opt.sample))) === 0).slice(0, Number(opt.sample));
  else if (!opt.all) throw new Error("Pass --sample N or --all.");
  if (!answers.length) {
    console.log("Every answer has clues already.");
    process.exit(0);
  }
  batchId = await submit(answers);
}
await wait(batchId);
const usage = await collect(batchId);
if (opt.sample) {
  const remaining = pickAnswers().length;
  const n = Number(opt.sample);
  console.log(`About ${remaining} answers left. At this sample's rate that's ~${Math.round((usage.output / n) * remaining / 1e6 * 10) / 10}M output tokens.`);
}
