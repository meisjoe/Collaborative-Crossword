// Builds data/us-frequency.tsv: how often each word appears in American
// English books published 1980-2019, from the Google Books Ngram dataset
// (American English corpus, 2020 release; license: CC BY 3.0).
// https://storage.googleapis.com/books/ngrams/books/datasetsv3.html
//
// Usage: node scripts/build-frequencies.mjs
// Streams ~4.5 GB from Google (nothing large is saved to disk); takes a while.
// Output columns: word, count (1980+), per-million, Zipf score.
// Zipf = log10(occurrences per billion words): ~7 for "the", ~4 for an
// ordinary word like "lettuce", under 2 for rare words.

import { spawn } from "node:child_process";
import readline from "node:readline";
import fs from "node:fs";

const BASE = "https://storage.googleapis.com/books/ngrams/books/20200217/eng-us";
const FILES = 14;
const FROM_YEAR = 1980;
const MIN_COUNT = 200; // drop typos and noise

function curl(url, gz = true) {
  // curl handles the proxy and TLS settings of this machine; gunzip decompresses.
  const cmd = `set -o pipefail; curl -sSfL --retry 5 "${url}"` + (gz ? " | gunzip -c" : "");
  return spawn("bash", ["-c", cmd], { stdio: ["ignore", "pipe", "inherit"] });
}

async function totalWords() {
  const c = curl(`${BASE}/totalcounts-1`, false);
  let text = "";
  for await (const chunk of c.stdout) text += chunk;
  let total = 0;
  for (const rec of text.trim().split(/\s+/)) {
    const [year, count] = rec.split(",").map(Number);
    if (year >= FROM_YEAR) total += count;
  }
  return total;
}

const counts = new Map();
for (let i = 0; i < FILES; i++) {
  const name = `1-${String(i).padStart(5, "0")}-of-${String(FILES).padStart(5, "0")}.gz`;
  const t = Date.now();
  const c = curl(`${BASE}/${name}`);
  const rl = readline.createInterface({ input: c.stdout, crlfDelay: Infinity });
  for await (const line of rl) {
    const tab = line.indexOf("\t");
    const token = line.slice(0, tab);
    // Skip part-of-speech-tagged duplicates (run_VERB), punctuation, digits.
    if (!/^[A-Za-z]{2,15}$/.test(token)) continue;
    let n = 0;
    for (const rec of line.slice(tab + 1).split("\t")) {
      const comma = rec.indexOf(",");
      if (Number(rec.slice(0, comma)) >= FROM_YEAR) n += Number(rec.slice(comma + 1, rec.indexOf(",", comma + 1)));
    }
    if (!n) continue;
    const w = token.toUpperCase(); // "Turkey" and "turkey" both count
    counts.set(w, (counts.get(w) ?? 0) + n);
  }
  const code = await new Promise((r) => c.on("close", r));
  if (code !== 0) throw new Error(`Download failed for ${name}`);
  console.log(`${name}: done in ${Math.round((Date.now() - t) / 1000)}s, ${counts.size} words so far`);
}

{
  const total = await totalWords();
  const rows = [...counts]
    .filter(([, n]) => n >= MIN_COUNT)
    .sort((a, b) => b[1] - a[1])
    .map(([w, n]) => {
      const perMillion = (n / total) * 1e6;
      return `${w}\t${n}\t${perMillion.toPrecision(4)}\t${(Math.log10(perMillion) + 3).toFixed(2)}`;
    });
  fs.writeFileSync(
    new URL("../data/us-frequency.tsv", import.meta.url),
    `# Google Books Ngram, American English 2020 release, books from ${FROM_YEAR}+. CC BY 3.0.\n# word\tcount\tper_million\tzipf\n` +
      rows.join("\n") + "\n",
  );
  console.log(`Wrote ${rows.length} words (corpus: ${total} words since ${FROM_YEAR})`);
}
