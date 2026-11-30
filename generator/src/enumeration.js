// How many words an answer is, for showing "(2 words)" after its clue.
// Answers are written in the grid without spaces (ICECREAM); the dictionary
// knows which are phrases ("ice cream") and the phrase list fills gaps. A
// single dictionary word (ATONE) is never split, even if it could be read as
// a phrase ("at one").

import fs from "node:fs";

let phrases = null; // ANSWER -> [word lengths]

function load() {
  phrases = new Map();
  const single = new Set();
  const dir = new URL("../data/", import.meta.url);
  for (const line of fs.readFileSync(new URL("dictionary.tsv", dir), "utf8").split("\n")) {
    if (!line || line.startsWith("#")) continue;
    const cols = line.split("\t");
    const [word, phrase] = [cols[0], cols[5]];
    if (phrase) add(word, phrase);
    else single.add(word);
  }
  const list = new URL("phrase-candidates.txt", dir);
  if (fs.existsSync(list)) {
    for (const phrase of fs.readFileSync(list, "utf8").split("\n")) {
      const key = phrase.replace(/[^A-Za-z]/g, "").toUpperCase();
      if (key && !single.has(key) && !phrases.has(key)) add(key, phrase);
    }
  }
}

function add(key, phrase) {
  const lengths = phrase
    .split(/[\s-]+/)
    .map((w) => w.replace(/[^A-Za-z]/g, "").length)
    .filter((n) => n > 0);
  if (lengths.length > 1 && lengths.reduce((a, b) => a + b, 0) === key.length) phrases.set(key, lengths);
}

/** Word lengths of a multi-word answer (e.g. [3, 5] for ICECREAM), or null for one word. */
export function wordLengths(answer) {
  if (!phrases) load();
  return phrases.get(String(answer).toUpperCase()) ?? null;
}
