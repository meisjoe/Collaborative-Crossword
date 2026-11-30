// Drafts clues for a filled grid with Claude, and reviews the answers.
//
// Claude writes several original clues per answer and flags answers that
// shouldn't be in a published puzzle (offensive, too obscure, not a real
// word). The generator re-fills the grid without flagged answers.


const MODEL = process.env.CLUE_MODEL ?? "claude-opus-5-5";

const DIFFICULTY_GUIDE = {
  easy: "Easy (Monday-style): straightforward definitions and fill-in-the-blanks. No wordplay a beginner would miss.",
  medium: "Medium (Wednesday-style): mostly direct clues, some light misdirection and a little wordplay.",
  hard: "Hard (Saturday-style): misdirection, clever wordplay, vague-but-fair clues. Mark wordplay clues with a trailing '?'.",
  expert: "Expert (big 21x21, hardest): Saturday-level misdirection and wordplay throughout, specialist knowledge welcome, vague-but-fair clues. Mark wordplay clues with a trailing '?'.",
};

const SYSTEM = `You are an experienced crossword editor writing clues for an original puzzle.

Rules for clues:
- Write original clues in your own words. Do not reproduce memorable or distinctive clues from published puzzles; common definitional phrasings are fine.
- A clue must match its answer's part of speech, tense and number (plural answer -> plural clue).
- Never use the answer, or a form of it, in its own clue.
- Some answers are two-word phrases written without the space (ICECREAM = "ice cream"). Clue the whole phrase, as crosswords do; don't mention the word count.
- Abbreviated answers need a signal in the clue: an abbreviation in the clue itself ("Govt. agency"), "for short", or "Abbr." at the end. Clue what it stands for or where solvers see it (e.g. NASA: "Moon-landing org."). Never mark an abbreviation "obscure" just for being an abbreviation.
- Fill-in-the-blank clues use ___ for the missing word.
- Keep clues short: usually under 10 words.
- Keep the puzzle friendly: no clues about violence, sex, slurs, or anything you wouldn't print in a family newspaper.

Review every answer and set "problem":
- "offensive": a slur, vulgarity, or a word that would upset solvers in any reasonable sense
- "obscure": a typical solver at this difficulty is unlikely to know it, and it's not inferable from crossings alone (e.g. rare surnames, archaic words, technical jargon)
- "not_a_word": not a real word, name or phrase
- "none": fine to publish

Each answer may come with dictionary senses and its US usage frequency as a Zipf score (log10 occurrences per billion words in American books: 5+ very common, 4 common, 3 less common, under 2.75 rare). Use the senses to clue a real meaning (you may pick any well-known sense, including ones not listed). Use the frequency as evidence for "obscure", alongside your own judgment: a rare-in-books word can still be well known (e.g. slang), and a common word can still be unfit.

Give your best clue as "clue" and two alternatives in "alternates".

Rate how hard your chosen clue is to solve, as "clue_difficulty" (used to score players):
1 = straightforward definition or fill-in-the-blank most solvers get at once
2 = needs some thought: a less common meaning, light misdirection, or general knowledge
3 = genuinely tricky: wordplay, strong misdirection, or specialist knowledge`;

const SCHEMA = {
  type: "object",
  properties: {
    clues: {
      type: "array",
      items: {
        type: "object",
        properties: {
          id: { type: "string", description: "The slot id exactly as given, e.g. 12A" },
          answer: { type: "string" },
          clue: { type: "string" },
          alternates: { type: "array", items: { type: "string" } },
          problem: { type: "string", enum: ["none", "offensive", "obscure", "not_a_word"] },
          clue_difficulty: { type: "integer", enum: [1, 2, 3] },
        },
        required: ["id", "answer", "clue", "alternates", "problem", "clue_difficulty"],
        additionalProperties: false,
      },
    },
  },
  required: ["clues"],
  additionalProperties: false,
};

/**
 * @param {Array<{number:number, dir:string, answer:string}>} slots
 * @param {{difficulty?: "easy"|"medium"|"hard", theme?: string}} opts
 * @returns {Promise<Map<string, {clue:string, alternates:string[], problem:string}>>} keyed by slot id ("12A")
 */
export async function writeClues(slots, { difficulty = "medium", theme, lexicon } = {}) {
  // Loaded only here, so making puzzles from the clue bank (no API key) works
  // without the Anthropic package installed.
  const { default: Anthropic } = await import("@anthropic-ai/sdk");
  const client = new Anthropic();
  // Give Claude the dictionary sense(s) and US frequency for each answer, so
  // clues match a real meaning and the familiarity check is grounded in data.
  const list = slots
    .map((s) => {
      let line = `${slotId(s)}: ${s.answer} (${s.answer.length})`;
      const phrase = lexicon?.phraseOf(s.answer);
      if (phrase) line += ` = the phrase "${phrase}"`;
      if (!lexicon) return line;
      const e = lexicon.lookup(s.answer);
      const z = lexicon.zipf(s.answer);
      line += ` [US frequency: Zipf ${z.toFixed(1)}`;
      if (lexicon.isAbbreviation(s.answer)) line += "; ABBREVIATION: the clue must signal it";
      else if (!e && z < 4.5) line += "; not in dictionary";
      if (e) {
        if (e.inflectionOf) line += `; form of ${e.inflectionOf}`;
        if (e.pos.length) line += `; ${e.pos.join("/")}`;
        if (e.proper) line += "; proper noun";
        if (e.definitions.length) line += `; senses: ${e.definitions.slice(0, 2).join(" | ")}`;
      }
      return line + "]";
    })
    .join("\n");
  const user = [
    `Difficulty: ${DIFFICULTY_GUIDE[difficulty] ?? DIFFICULTY_GUIDE.medium}`,
    theme ? `Theme: "${theme}". Where it comes naturally, give theme-related clues a nod to the theme.` : null,
    `Write clues for every answer below (id: ANSWER (length)).`,
    list,
  ]
    .filter(Boolean)
    .join("\n\n");

  const response = await client.beta.messages.create({
    model: MODEL,
    max_tokens: 16000,
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default", // if the model declines, the API retries on a fallback model
    output_config: {
      effort: "medium",
      format: { type: "json_schema", schema: SCHEMA },
    },
    system: SYSTEM,
    messages: [{ role: "user", content: user }],
  });

  if (response.stop_reason === "refusal") {
    throw new Error(`Clue writer declined: ${response.stop_details?.explanation ?? "no details"}`);
  }
  if (response.stop_reason === "max_tokens") {
    throw new Error("Clue writer ran out of room; try a smaller grid");
  }
  const text = response.content
    .filter((b) => b.type === "text")
    .map((b) => b.text)
    .join("");
  const { clues } = JSON.parse(text);
  const byId = new Map(clues.map((c) => [c.id.toUpperCase().replace(/\s/g, ""), c]));
  const out = new Map();
  for (const s of slots) {
    const c = byId.get(slotId(s));
    if (!c) throw new Error(`Clue writer skipped ${slotId(s)} ${s.answer}`);
    out.set(slotId(s), { clue: c.clue, alternates: c.alternates, problem: c.problem, clueDifficulty: c.clue_difficulty });
  }
  return { clues: out, usage: response.usage, model: response.model };
}

export function slotId(s) {
  return `${s.number}${s.dir === "across" ? "A" : "D"}`;
}
