# Crossword Generator

Makes original crossword puzzles: builds a symmetric grid, fills it with real
words, then clues it, either from the **clue bank** (about 190,000 clues,
no API key needed) or by having Claude write the clues and flag any answers
that shouldn't be there (offensive, too obscure, not a word). Flagged answers
are swapped out automatically.

Output is an `.ipuz` file (an open crossword format most apps can read) and a
`preview.html` page for reviewing the puzzle.

## Setup

Requires Node.js 20+.

```bash
npm install
export ANTHROPIC_API_KEY=sk-ant-...   # optional: Claude writes clues; without it, clues come from the clue bank
```

## Usage

```bash
node generate.mjs --size 5 --difficulty easy          # a mini
node generate.mjs --size 7 --count 5                  # five 7x7s
node generate.mjs --size 9 --theme "pizza night" --include PIZZA --include OVEN
node generate.mjs --size 15 --difficulty hard --title "Saturday Stumper" --author "Your Name"
node generate.mjs --size 21 --difficulty expert       # Sunday-size expert (about 30s to 4 min)
node generate.mjs --size 7 --bank-clues               # clues from the clue bank even with an API key
node generate.mjs --size 7 --no-clues                 # grid only
node generate.mjs --layout layouts/mini-corners.txt   # your own black-square layout
node generate.mjs --help                              # every option
```

Puzzles are saved to `puzzles/<date>-<size>-<seed>/`. Open `preview.html` in a
browser and use the buttons to show answers and Claude's alternate clues.
Re-running with the same `--seed` (and no clues changed) reproduces the grid.

## How it works

| Step | File | What it does |
|---|---|---|
| Dictionary | `data/dictionary.tsv`, `src/lexicon.js` | Open English WordNet: is it a real word (including plurals and verb forms), part of speech, definitions. |
| US frequency | `data/us-frequency.tsv`, `src/lexicon.js` | How often each word appears in American books from 1980 on (Google Books Ngrams). |
| Word list | `data/wordlist.txt`, `src/wordlist.js` | Candidate words, each scored 0-60 from its US frequency, minus 25 points if it is not in the dictionary. Indexed so "words that fit C?T" is instant. |
| Difficulty | `src/difficulty.js` | Rates each puzzle's vocabulary from its answers' US frequency. |
| Layout | `src/grid.js` | Random black-square layout following American rules: rotational symmetry, every word 3+ letters, all squares connected. |
| Fill | `src/fill.js` | Backtracking search: fills the most-constrained slot first, checks crossings stay fillable, prefers familiar words, retries with a new layout if stuck. |
| Clue bank | `data/clue-bank.tsv`, `src/cluebank.js` | Several clues per answer, rated easy/medium/hard. Easy puzzles take easy clues first, hard ones hard clues; the other clues become hints. Answers it doesn't cover get dictionary drafts. |
| Clues (Claude) | `src/clues.js` | With an API key: one Claude call per puzzle writes a clue plus two alternates for every answer, and reviews each answer. Claude is given each answer's dictionary senses and US frequency. |
| Export | `src/ipuz.js`, `src/preview.js` | `.ipuz` file and the review page. |

## The clue bank

`data/clue-bank.tsv` holds about 190,000 clues for 70,000 answers (85% of the
word list), each rated 1 easy, 2 medium or 3 hard. `scripts/build-clue-bank.mjs` builds it from:

- **Hand-written clues** in `data/curated-clues.tsv` (about 830, for the short
  words that fill most grids: ERA, ORE, ALOE, OAK, plus function words like
  THAN and WHICH, and month and other abbreviations). These always come first.
  Add to this file freely, then rebuild.
- **Open English WordNet** (CC BY 4.0): synonyms (GLEAM: "Glow"; a common
  synonym for the main meaning is an easy clue, rarer meanings hard),
  fill-in-the-blanks only from common two-word phrases (SCHOOL: "High ___",
  SOLAR: "___ energy"; the phrase must be a WordNet entry that's frequent in
  US books, never an example sentence), categories
  ("Kind of tree"), and full names for abbreviations ("Ribonucleic acid, for
  short"). Word forms get matching synonyms (CARRIED: "Transported") or borrow
  their base word's (MEALS: "Suppers").
- **Definitions are only hints**, never the clue itself: players found them
  dull. When the generator uses the bank, words it can only define are avoided
  in grids unless the fill needs one.

It is **family-friendly**: clues mentioning sexual, bodily or drug topics are
dropped, and answers whose main meaning is one of those are listed in
`data/adult-words.txt` and kept out of grids. Clues never contain the answer.
WordNet clues are plain; they're fine for testing and casual play, while
Claude's (or an editor's) are livelier.

## Puzzle style

Standard American crosswords, the kind in most US newspapers: a square grid,
black squares in a rotationally symmetric pattern, every answer at least 3
letters, every letter in both an Across and a Down answer, numbered clues.
Sizes from a 5x5 mini to a 15x15 daily.

## Abbreviations

Common abbreviations are allowed, as in newspaper crosswords: 227 of them, like
NASA, ETC, ATM, ASAP, CEO, URL, MPH (`data/abbreviations.txt`). They come from
SCOWL's graded abbreviation lists (common levels only) and must also be
reasonably frequent in US books. Then:

- they score 10 points lower than real words, so the filler prefers words
- each puzzle allows about one per 10 answers (`--max-abbrevs N` to change,
  `--no-abbreviations` to turn them off)
- Claude is told which answers are abbreviations and signals them in the clue
  ("Moon-landing org.", "for short", "Abbr.")
- they're listed in the generator's output and marked "abbr." in the preview

Words that are also ordinary words or names (ERA, SUN, WED, BASIC) count as words.

## Difficulty

Two things make a crossword hard: the words in the grid and the clues.

**Words.** Every word gets a US usage frequency as a *Zipf score*: log10 of
how many times it appears per billion words in American books published
1980 on (Google Books Ngrams). Real measured examples:

| Zipf | Tier | Examples |
|---|---|---|
| 4.5+ | very common | HOUSE 5.5, WATER 5.6, SMILE 4.6 |
| 3.25-4.5 | common | OVAL 3.7, LETTUCE 3.5, TENOR 3.5 |
| 2.5-3.25 | less common | OBOE 2.9, ALOE 2.7 |
| under 2.5 | rare | EWER 2.3, ADZE 2.0, ETUI 1.2 |

After filling, each puzzle's vocabulary is rated:

- **easy**: no rare words, at most 10% less common
- **medium**: at most 5% rare, at most 25% less common or rare
- **hard**: anything beyond that

The rating, the hardest answers, and each answer's tier (in the preview, when
answers are shown) are reported for every puzzle. `--difficulty` steers the
filler toward that rating: it sets the word-familiarity floor, how strongly
familiar words are preferred, and (for grids up to 9x9) tries several fills and
keeps the closest match. Thresholds and floors are in `src/difficulty.js`.

What to expect today: 5x5 to 9x9 grids usually hit the requested level.
11x11 and up usually rate one level harder than requested, and 13x13 and 15x15
come out hard: big grids need more words than the common-word pool can supply.
A crossword word list with phrases (ICE CREAM, ON TIME) is the fix.

**Clues.** `--difficulty` also tells Claude how tricky to make the clues
(Monday-style definitions up to Saturday-style misdirection). Claude is given
each answer's dictionary meanings and US frequency, and uses them when it
decides whether an answer is too obscure.

**Limits of book frequency.** Slang and spoken words (ZIT 1.9, YEP 3.2) score
lower than people's real familiarity, and a few bookish words score higher.
Claude's review weighs both.

## Tuning quality

- `--min-score`: override the familiarity floor, 0-60 (score 45 = Zipf 4,
  30 = Zipf 3). Lower = faster fills with more obscure words.
- `data/exclude.txt`: words never to use. The generator adds answers Claude
  flags as offensive or non-words here automatically. Add your own any time.
- `data/blocklist.txt`: words stripped when the word list is built.
- Swap in another word list: any `WORD;SCORE` file works (the format
  constructors share). Check its license before using it commercially.

## Expected fill quality

The word list is built from general English sources, not a curated crossword
list. It includes two-word phrases from the dictionary (ICE CREAM, ON TIME),
scored by how often they appear in US books (`scripts/build-phrase-frequencies.sh`),
but it still lets in some dull words. The Claude review catches the worst; a human edit pass
is still recommended before publishing. With the default settings, grids up
to 9x9 fill in a few seconds, 11x11 in about 10s, and 13x13/15x15 in under
about a minute (words capped at 10 letters by default).

## Licensing

- Word list derived from SCOWL by Kevin Atkinson and contributors, which
  permits commercial use. See `data/SCOWL-LICENSE.txt`; keep that notice if you
  distribute the list.
- Dictionary: Open English WordNet 2024, CC BY 4.0
  (github.com/globalwordnet/english-wordnet). Credit it if you publish the data.
- US frequency: Google Books Ngram Viewer datasets (American English, 2020
  release), CC BY 3.0. Credit Google Books Ngrams if you publish the data.
- Clue bank: hand-written clues are original; the rest are derived from Open
  English WordNet (CC BY 4.0), so credit WordNet if you publish the bank.
- Claude is instructed to write original clues and not reproduce distinctive
  clues from published puzzles.

## Rebuilding the data

```bash
# Dictionary (~13 MB download)
curl -LO https://github.com/globalwordnet/english-wordnet/releases/download/2024-edition/english-wordnet-2024.xml.gz
gunzip english-wordnet-2024.xml.gz
node scripts/build-dictionary.mjs english-wordnet-2024.xml

# US frequency (streams ~4.5 GB from Google; a few minutes)
node scripts/build-frequencies.mjs

# Word list (needs the two above)
curl -L -o scowl.tgz https://downloads.sourceforge.net/wordlist/scowl-2020.12.07.tar.gz
tar xzf scowl.tgz
node scripts/build-wordlist.mjs scowl-2020.12.07

# Clue bank (needs the word list; uses the same WordNet download, gzipped is fine)
node scripts/build-clue-bank.mjs english-wordnet-2024.xml.gz
```

## 21x21 (expert)

Expert puzzles are 21x21 with the hardest vocabulary and clues. Big grids need
two extra tricks in the filler (`src/fill.js`), switched on above 15x15:
- **Lookahead:** prefer words that leave their crossing slots the most options.
- **Backjumping:** on a dead end, jump straight back to the word that caused it
  instead of retrying everything placed since.
Words are capped at 9 letters and about 19% of squares are black; longer words
made the search stall. A grid takes about 30 seconds to 4 minutes.
