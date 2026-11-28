// Builds data/dictionary.tsv from Open English WordNet (CC BY 4.0,
// https://github.com/globalwordnet/english-wordnet).
//
// Usage: node scripts/build-dictionary.mjs <english-wordnet-2024.xml>
//
// Output columns: WORD, parts of speech, base word (for irregular forms
// like RAN -> run), proper-noun flag, and up to 3 short definitions
// (WordNet lists the most common sense first).

import fs from "node:fs";
import readline from "node:readline";

const file = process.argv[2];
if (!file) {
  console.error("Usage: node scripts/build-dictionary.mjs <english-wordnet.xml>");
  process.exit(1);
}

const unescape = (s) =>
  s.replace(/&apos;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
const POS = { n: "noun", v: "verb", a: "adj", s: "adj", r: "adv" };

const entries = new Map(); // WORD -> {pos:Set, proper:bool, synsets:[], base:null}
const forms = new Map(); // irregular form -> base WORD
const definitions = new Map(); // synset id -> definition

let current = null;
const rl = readline.createInterface({ input: fs.createReadStream(file), crlfDelay: Infinity });
let synsetId = null;
for await (const line of rl) {
  let m;
  if ((m = line.match(/<Lemma writtenForm="([^"]+)" partOfSpeech="(\w)"/))) {
    const written = unescape(m[1]);
    // Single words only (no phrases), and no all-caps abbreviations (LDL, GPA).
    if (!/^[A-Za-z]{3,15}$/.test(written) || /^[A-Z]{2,}$/.test(written)) {
      current = null;
      continue;
    }
    const word = written.toUpperCase();
    if (!entries.has(word)) entries.set(word, { pos: new Set(), proper: true, synsets: [], base: null });
    current = entries.get(word);
    current.pos.add(POS[m[2]]);
    if (/^[a-z]/.test(written)) current.proper = false; // a lowercase sense exists, so not only a name
    current.lemma = word;
    current.lemmaPos = POS[m[2]];
  } else if (current && (m = line.match(/<Form writtenForm="([^"]+)"/))) {
    const f = unescape(m[1]);
    if (/^[A-Za-z]{3,15}$/.test(f)) forms.set(f.toUpperCase(), { base: current.lemma, pos: current.lemmaPos });
  } else if (current && (m = line.match(/<Sense [^>]*synset="([^"]+)"/))) {
    current.synsets.push(m[1]);
  } else if (line.includes("</LexicalEntry>")) {
    current = null;
  } else if ((m = line.match(/<Synset id="([^"]+)"/))) {
    synsetId = m[1];
  } else if (synsetId && (m = line.match(/<Definition>(.*)<\/Definition>/))) {
    definitions.set(synsetId, unescape(m[1]));
    synsetId = null;
  }
}

const rows = [];
for (const [word, e] of entries) {
  const defs = [...new Set(e.synsets.map((s) => definitions.get(s)).filter(Boolean))].slice(0, 3);
  rows.push([word, [...e.pos].join(","), "", e.proper ? "1" : "0", defs.join(" | ")]);
}
for (const [form, { base, pos }] of forms) {
  if (!entries.has(form)) rows.push([form, pos, base, "0", ""]);
}
rows.sort((a, b) => a[0].localeCompare(b[0]));
fs.writeFileSync(
  new URL("../data/dictionary.tsv", import.meta.url),
  "# From Open English WordNet 2024 (CC BY 4.0). word\tpos\tbase\tproper\tdefinitions\n" +
    rows.map((r) => r.map((x) => x.replace(/[\t\n]/g, " ")).join("\t")).join("\n") + "\n",
);
console.log(`Wrote ${rows.length} entries (${forms.size} irregular forms)`);
