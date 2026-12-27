// Makes new puzzles on request. When a group (or solo player) has seen every
// puzzle at a size and level, the app queues a request (request_puzzle); this
// worker picks requests up, runs the generator, and adds the result to the
// library, where it's unseen by everyone.
//
//   node scripts/puzzle-worker.mjs           (keeps running; Ctrl-C to stop)
//   node scripts/puzzle-worker.mjs --once    (handle what's waiting, then exit)
//
// It also keeps stock: every few minutes it checks that each level has at least
// 20 puzzles the busiest player hasn't seen (app_config pool_min_unseen) and
// queues more if not. Players' own requests are always made first.
//
// Same connection settings as load-puzzles.mjs (SUPABASE_URL and
// SUPABASE_SERVICE_ROLE_KEY, or the local stack). With ANTHROPIC_API_KEY set the
// generator writes clues with Claude; without it, clues come from the clue bank.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { serviceClient, findIpuz, loadIpuzFile } from "./load-puzzles.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const generator = path.join(root, "generator", "generate.mjs");
const POLL_MS = Number(process.env.PUZZLE_WORKER_POLL_MS ?? 3000);
// How often to check that every level has enough puzzles the busiest player
// hasn't seen (puzzle_stock in the database), and queue more if not.
const STOCK_EVERY_MS = Number(process.env.PUZZLE_STOCK_EVERY_MS ?? 5 * 60 * 1000);
const TRIES = 4; // a fresh grid can score a level off; try again a few times
const once = process.argv.includes("--once");
const db = serviceClient();
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);

// The admins' excluded words (Admin > Excluded words), fresh for every puzzle.
async function excludedWords(dir) {
  const words = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await db.from("excluded_words").select("word").range(from, from + 999);
    if (error) throw error;
    words.push(...data.map((r) => r.word));
    if (data.length < 1000) break;
  }
  const file = path.join(dir, "excluded.txt");
  fs.writeFileSync(file, words.join("\n") + "\n");
  return file;
}

async function generate(size, level) {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), "puzzle-"));
  const args = [generator, "--size", String(size), "--difficulty", level, "--count", "1", "--seed", String(Math.floor(Math.random() * 1e9)), "--out", out,
    "--exclude-file", await excludedWords(out)];
  // Without ANTHROPIC_API_KEY the generator takes clues from the clue bank.
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, args, { cwd: path.dirname(generator), stdio: ["ignore", "ignore", "pipe"] });
    let err = "";
    child.stderr.on("data", (d) => (err += d));
    // 21x21 expert grids take up to several minutes.
    const timer = setTimeout(() => child.kill(), (size > 15 ? 25 : 10) * 60 * 1000);
    child.on("close", (code) => {
      clearTimeout(timer);
      const file = code === 0 ? findIpuz(out)[0] : null;
      // Report the actual error line, not the trailing "Node.js vNN" footer of a crash.
      const lines = err.trim().split("\n").map((l) => l.trim()).filter(Boolean);
      const why = lines.find((l) => /Error|error:|Couldn't/.test(l)) ?? lines.filter((l) => !/^Node\.js v/.test(l)).pop();
      file ? resolve({ file, out }) : reject(new Error(why || `generator exited ${code}`));
    });
  });
}

async function handle(req) {
  log(`request ${req.id}: ${req.size}x${req.size} ${req.level}${req.reason === "stock" ? " (stock)" : ""}`);
  let made = null;
  for (let i = 1; i <= TRIES && !made; i++) {
    const { file, out } = await generate(req.size, req.level);
    try {
      let id;
      try {
        id = await loadIpuzFile(db, file);
      } catch (e) {
        // e.g. a word with only a draft clue: make another puzzle instead.
        log(`  try ${i}: not loaded (${e.message}); trying again`);
        continue;
      }
      const { data } = await db.from("puzzles").select("size, difficulty_score").eq("id", id).single();
      const score = data?.difficulty_score ?? 5;
      // Every 21x21 is expert; other sizes take their level from the score.
      const level = data?.size >= 21 ? "expert" : score <= 3 ? "easy" : score <= 6 ? "medium" : "hard";
      // A near miss still goes in the library for that other level.
      if (level === req.level) made = id;
      else log(`  try ${i}: scored ${score}/10 (${level}); trying again`);
    } finally {
      fs.rmSync(out, { recursive: true, force: true });
    }
  }
  if (!made) throw new Error(`couldn't make a ${req.level} puzzle`);
  const { error } = await db.rpc("finish_puzzle_request", { req: req.id, made, err: null });
  if (error) throw error;
  log(`  done: puzzle ${made}`);
}

let stopping = false;
process.on("SIGINT", () => (stopping = true));
process.on("SIGTERM", () => (stopping = true));

async function topUp() {
  const { data, error } = await db.rpc("stock_puzzle_requests");
  if (error) return log("stock check failed:", error.message);
  const { data: stock } = await db.rpc("puzzle_stock");
  log(`stock: ${(stock ?? []).map((s) => `${s.level} ${s.unseen_for_busiest} unseen (${s.queued} queued)`).join(", ")}${data ? `; queued ${data} more` : ""}`);
}

log("puzzle worker ready");
let lastTopUp = 0;
while (!stopping) {
  if (!once && Date.now() - lastTopUp > STOCK_EVERY_MS) {
    lastTopUp = Date.now();
    await topUp();
  }
  const { data: req, error } = await db.rpc("claim_puzzle_request");
  if (error) {
    log("claim failed:", error.message);
  } else if (req?.id) {
    try {
      await handle(req);
    } catch (e) {
      log(`  failed: ${e.message}`);
      await db.rpc("finish_puzzle_request", { req: req.id, made: null, err: e.message.slice(0, 500) });
    }
    continue; // check for more straight away
  } else if (once) {
    break;
  }
  await new Promise((r) => setTimeout(r, POLL_MS));
}
log("puzzle worker stopped");
