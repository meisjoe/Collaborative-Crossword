// Loads generated .ipuz puzzles into the database's puzzle pool.
//
//   node scripts/load-puzzles.mjs generator/puzzles
//
// Safe to run again: a puzzle whose answer grid is already in the database is
// skipped, so loading the same folder twice adds nothing the second time.
//
// Uses the local Supabase stack by default. For a hosted project set
// SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY (keep that key secret: it
// bypasses all security rules). The puzzle worker reuses loadIpuzFile().

import fs from "node:fs";
import path from "node:path";
import { execSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { createClient } from "@supabase/supabase-js";
import { wordLengths } from "../generator/src/enumeration.js";

// Service-role client: from the environment, or the local stack.
export function serviceClient() {
  let url = process.env.SUPABASE_URL;
  let key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) {
    let s;
    try {
      s = JSON.parse(execSync("npx supabase status -o json", { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }));
    } catch {
      console.error(
        "No database to load into.\n" +
          "For the hosted project, set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY first, e.g. in PowerShell:\n" +
          '  $env:SUPABASE_URL = "https://<project-ref>.supabase.co"\n' +
          '  $env:SUPABASE_SERVICE_ROLE_KEY = "<service_role key from Supabase: Project Settings -> API Keys>"\n' +
          "For the local stack, start it with: npx supabase start",
      );
      process.exit(1);
    }
    url = s.API_URL;
    key = s.SERVICE_ROLE_KEY;
  }
  return createClient(url, key, { auth: { persistSession: false } });
}

export function findIpuz(d) {
  return fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(d, e.name);
    return e.isDirectory() ? findIpuz(p) : e.name.endsWith(".ipuz") ? [p] : [];
  });
}

// Generator drafts that must never reach players: "(clue needed)", or a
// dictionary definition marked "(form of ___)" / "(usually plural)".
export const DRAFT_CLUE = /\(clue needed\)|form of _+|\(usually plural\)/i;
export const isDraftClue = (clue) => !clue || !clue.trim() || DRAFT_CLUE.test(clue);

// Written clues (by Claude or by hand) for swapping out a draft: ANSWER -> [[difficulty, clue]].
let written = null;
function writtenClues() {
  if (written) return written;
  written = new Map();
  const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "generator", "data");
  for (const f of ["claude-clues.tsv", "curated-clues.tsv"]) {
    const file = path.join(dir, f);
    if (!fs.existsSync(file)) continue;
    for (const line of fs.readFileSync(file, "utf8").split("\n")) {
      if (!line.trim() || line.startsWith("#")) continue;
      const [answer, level, clue] = line.split("\t");
      if (!clue || isDraftClue(clue)) continue;
      if (!written.has(answer)) written.set(answer, []);
      written.get(answer).push([Number(level) || 2, clue]);
    }
  }
  return written;
}
// The written clue nearest the puzzle's level, or an error naming the word.
export function writtenClueFor(answer, level) {
  const options = writtenClues().get(answer);
  if (!options?.length) throw new Error(`${answer} has no written clue yet (the puzzle has a draft clue for it)`);
  const best = Math.min(...options.map(([d]) => Math.abs(d - level)));
  const near = options.filter(([d]) => Math.abs(d - level) === best);
  return near[Math.floor(Math.random() * near.length)][1];
}

function convert(ipuz) {
  const n = ipuz.dimensions.width;
  const level = { easy: 1, medium: 2, hard: 3, expert: 3 }[ipuz.difficulty] ?? 2;
  const clueList = (list) =>
    list.map((c) => ({
      number: c.number,
      clue: isDraftClue(c.clue) ? writtenClueFor(c.answer, level) : c.clue,
      cells: c.cells.map(([col, row]) => [row - 1, col - 1]), // ipuz is [col,row] 1-based
      // Shown as "(2 words)" for phrases; theme answers carry their own word lengths.
      words: c.enumeration ? c.enumeration.split(",").length : (wordLengths(c.answer)?.length ?? 1),
      ...(c.theme ? { theme: true } : {}), // starred in the app
    }));
  // What makes each word hard, for leaderboard points.
  const editor = ipuz["org.crossword-generator:editor"] ?? {};
  const vocab = editor.vocabulary?.words ?? {};
  const levels = { easy: 1, medium: 2, hard: 3, expert: 3 };
  const words = ["Across", "Down"].flatMap((dir) =>
    ipuz.clues[dir].map((c) => {
      const v = vocab[c.answer] ?? {};
      return {
        dir: dir.toLowerCase(),
        number: c.number,
        cells: c.cells.map(([col, row]) => (row - 1) * n + (col - 1)),
        zipf: v.zipf ?? 3,
        abbreviation: !!v.abbreviation,
        clue_difficulty: editor.clueDifficulty?.[`${c.number}${dir[0]}`] ?? levels[ipuz.difficulty] ?? 2,
        // Extra clues, handed out one at a time as hints (each costs points).
        alt_clues: (editor.notes?.[`${c.number}${dir[0]}`]?.alternates ?? []).filter((alt) => alt && alt !== c.clue && !isDraftClue(alt)),
      };
    }),
  );
  // Themed puzzles: the theme, its reveal, and when it runs (a Sunday, or a daily date).
  const schedule = editor.schedule ?? {};
  return {
    words,
    daily: schedule.daily ?? null,
    puzzle: {
      ...(editor.theme ? { theme: editor.theme, theme_note: editor.themeNote ?? null } : {}),
      // Weekly puzzles stay out of regular play (unpublished) and open on their Sunday.
      ...(schedule.weekly ? { weekly_on: schedule.weekly, published: false } : {}),
      ...(schedule.daily ? { daily_on: schedule.daily } : {}),
      title: ipuz.title,
      author: ipuz.author ?? "",
      size: n,
      difficulty: ipuz.difficulty || "medium",
      grid: ipuz.puzzle,
      clues: { across: clueList(ipuz.clues.Across), down: clueList(ipuz.clues.Down) },
    },
    solution: ipuz.solution.map((row) => row.join("")).join(""),
  };
}

export const readIpuz = (file) => convert(JSON.parse(fs.readFileSync(file, "utf8")));

// Answer grids already in the database (solution -> puzzle id), to skip repeats.
export async function existingSolutions(db) {
  const seen = new Map();
  for (let from = 0; ; from += 1000) {
    const { data, error } = await db.from("puzzle_solutions").select("puzzle_id, solution").order("puzzle_id").range(from, from + 999);
    if (error) throw new Error(`Couldn't read existing puzzles: ${error.message}`);
    for (const r of data) seen.set(r.solution, r.puzzle_id);
    if (data.length < 1000) return seen;
  }
}

// Adds one puzzle to the library; returns its id.
export async function loadIpuzFile(db, file, parsed = readIpuz(file)) {
  const { puzzle, solution, words, daily } = parsed;
  const { data, error } = await db.from("puzzles").insert(puzzle).select("id").single();
  if (error) throw new Error(`${file}: ${error.message}`);
  if (daily) {
    // Scheduled as that day's daily (daily_puzzle_for picks it up).
    const { error: e4 } = await db.from("daily_puzzles").insert({ day: daily, puzzle_id: data.id });
    if (e4) throw new Error(`${file}: ${e4.message}`);
  }
  const { error: e2 } = await db.from("puzzle_solutions").insert({ puzzle_id: data.id, solution });
  if (e2) throw new Error(`${file}: ${e2.message}`);
  const { error: e3 } = await db.from("puzzle_words").insert(words.map((w) => ({ ...w, puzzle_id: data.id })));
  if (e3) throw new Error(`${file}: ${e3.message}`);
  return data.id;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const dir = process.argv[2];
  if (!dir) {
    console.error("Usage: node scripts/load-puzzles.mjs <folder with puzzle.ipuz files>");
    process.exit(1);
  }
  const db = serviceClient();
  const seen = await existingSolutions(db);
  let loaded = 0;
  const skipped = [];
  for (const file of findIpuz(dir)) {
    const parsed = readIpuz(file);
    if (seen.has(parsed.solution)) {
      skipped.push(path.relative(dir, file));
      continue;
    }
    seen.set(parsed.solution, await loadIpuzFile(db, file, parsed));
    loaded++;
  }
  console.log(`Loaded ${loaded} new puzzle${loaded === 1 ? "" : "s"}.`);
  if (skipped.length) console.log(`Skipped ${skipped.length} already in the database${skipped.length <= 10 ? `: ${skipped.join(", ")}` : ""}.`);
}
