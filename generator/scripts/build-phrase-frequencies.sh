#!/usr/bin/env bash
# Builds data/us-phrase-frequency.tsv: how often each two-word phrase in
# data/phrase-candidates.txt appears in American English books from 1980 on
# (Google Books Ngram dataset, American English 2-grams, 2020 release; CC BY 3.0).
#
# Usage: bash scripts/build-phrase-frequencies.sh [parallel jobs, default 4]
#
# Streams ~180 GB (365 files) from Google without saving them; with 4 jobs it
# takes about an hour. Same columns as us-frequency.tsv: phrase, count,
# per-million, Zipf.
set -euo pipefail
cd "$(dirname "$0")/.."

JOBS="${1:-4}"
BASE="https://storage.googleapis.com/books/ngrams/books/20200217/eng-us"
FILES=365
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
export BASE WORK
KEEP="$PWD/data/phrase-candidates.txt"
export KEEP

one_file() {
  local i="$1"
  local name
  name="2-$(printf %05d "$i")-of-00365.gz"
  for attempt in 1 2 3; do
    if curl -sSfL "$BASE/$name" | gunzip -c | mawk -F'\t' -v KEEP="$KEEP" '
      BEGIN { while ((getline line < KEEP) > 0) keep[line] = 1 }
      {
        t = tolower($1)
        if (!(t in keep)) next
        s = 0
        for (i = 2; i <= NF; i++) { split($i, a, ","); if (a[1] >= 1980) s += a[2] }
        if (s > 0) print t "\t" s
      }' > "$WORK/$i.part"; then
      echo "$name done" >&2
      return 0
    fi
    echo "$name failed (attempt $attempt), retrying" >&2
    sleep 5
  done
  return 1
}
export -f one_file

seq 0 $((FILES - 1)) | xargs -P "$JOBS" -I{} bash -c 'one_file {}'

# Words in the 2-gram corpus since 1980, to put phrases on the same Zipf scale as single words.
TOTAL=$(curl -sSfL "$BASE/totalcounts-2" | tr '\t' '\n' | mawk -F, '$1 >= 1980 { s += $2 } END { printf "%.0f", s }')

{
  echo "# Google Books Ngram, American English 2-grams, 2020 release, books from 1980+. CC BY 3.0."
  echo "# phrase	count	per_million	zipf"
  cat "$WORK"/*.part |
    mawk -F'\t' -v T="$TOTAL" '
      { c[$1] += $2 }
      END { for (p in c) if (c[p] >= 100) { pm = c[p] / T * 1e6; printf "%s\t%d\t%.4g\t%.2f\n", p, c[p], pm, log(pm) / log(10) + 3 } }' |
    sort -t$'\t' -k2,2nr
} > data/us-phrase-frequency.tsv
echo "Wrote $(($(wc -l < data/us-phrase-frequency.tsv) - 2)) phrases (corpus: $TOTAL words since 1980)" >&2
