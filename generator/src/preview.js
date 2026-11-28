// Renders a self-contained HTML page for reviewing a generated puzzle:
// the grid, the clues, the alternates Claude suggested, and any answers it
// flagged. Toggle "Show answers" to check the fill.

const esc = (s) =>
  String(s).replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]);

export function previewHtml(ipuz) {
  const n = ipuz.dimensions.width;
  const editor = ipuz["org.crossword-generator:editor"] ?? {};
  const notes = editor.notes ?? {};
  const vocab = editor.vocabulary;
  const cells = ipuz.puzzle
    .map((row, r) =>
      row
        .map((v, c) =>
          v === "#"
            ? `<div class="cell black"></div>`
            : `<div class="cell">${v ? `<span class="num">${v}</span>` : ""}<span class="letter">${esc(ipuz.solution[r][c])}</span></div>`,
        )
        .join(""),
    )
    .join("");
  const clueSection = (dir) => {
    const key = dir === "Across" ? "A" : "D";
    const items = ipuz.clues[dir]
      .map((c) => {
        const note = notes[`${c.number}${key}`];
        const flag = note && note.problem !== "none" ? `<span class="flag">${esc(note.problem.replace("_", " "))}</span>` : "";
        const alts = note?.alternates?.length
          ? `<ul class="alts">${note.alternates.map((a) => `<li>${esc(a)}</li>`).join("")}</ul>`
          : "";
        const v = vocab?.words?.[c.answer];
        const freq = v
          ? ` <span class="freq ${v.tier.replace(" ", "-")}" title="US usage frequency (Zipf)">${v.abbreviation ? "abbr. · " : ""}${esc(v.tier)} · ${v.zipf.toFixed(1)}${v.inDictionary ? "" : " · not in dictionary"}</span>`
          : "";
        return `<li><span class="cn">${c.number}</span><div><div>${esc(c.clue || "(clue needed)")} ${flag}</div><div class="ans">${esc(c.answer)}${freq}</div>${alts}</div></li>`;
      })
      .join("");
    return `<section><h2>${dir}</h2><ol class="clues">${items}</ol></section>`;
  };
  const meta = [
    ipuz.difficulty && `Clue difficulty: ${ipuz.difficulty}`,
    vocab && `Vocabulary: ${vocab.rating} (average US frequency ${vocab.averageZipf}; ${vocab.counts["less common"]} less common, ${vocab.counts.rare} rare)`,
    editor.theme && `Theme: ${editor.theme}`,
  ]
    .filter(Boolean)
    .map(esc)
    .join(" · ");

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(ipuz.title)}</title>
<style>
:root { --bg:#faf9f6; --fg:#1d1d1b; --muted:#6b6a66; --line:#1d1d1b; --cell:#fff; --black:#1d1d1b; --accent:#b4441c; --panel:#f0eee8; }
@media (prefers-color-scheme: dark) { :root:not([data-theme="light"]) { --bg:#171716; --fg:#ecebe6; --muted:#9c9a94; --line:#5c5b57; --cell:#242422; --black:#000; --accent:#f08a5d; --panel:#21211f; } }
:root[data-theme="dark"] { --bg:#171716; --fg:#ecebe6; --muted:#9c9a94; --line:#5c5b57; --cell:#242422; --black:#000; --accent:#f08a5d; --panel:#21211f; }
* { box-sizing: border-box; }
body { margin:0; background:var(--bg); color:var(--fg); font:15px/1.45 system-ui, -apple-system, Segoe UI, sans-serif; }
main { max-width: 1100px; margin: 0 auto; padding: 24px 16px 48px; }
h1 { font-size: 24px; margin: 0 0 4px; }
.meta { color: var(--muted); margin-bottom: 16px; }
.controls { margin-bottom: 16px; display:flex; gap: 8px; flex-wrap: wrap; }
button { font: inherit; padding: 6px 12px; border: 1px solid var(--line); background: var(--cell); color: var(--fg); border-radius: 6px; cursor: pointer; }
.layout { display: grid; grid-template-columns: minmax(0, 520px) 1fr; gap: 32px; align-items: start; }
.grid { display: grid; grid-template-columns: repeat(${n}, 1fr); border: 2px solid var(--line); background: var(--line); gap: 1px; aspect-ratio: 1; width: 100%; }
.cell { background: var(--cell); position: relative; display:flex; align-items:center; justify-content:center; container-type: inline-size; }
.cell.black { background: var(--black); }
.num { position:absolute; top: 2%; left: 5%; font-size: 26cqw; line-height:1; color: var(--muted); }
.letter { font-size: 55cqw; font-weight: 600; visibility: hidden; }
body.show .letter, body.show .ans { visibility: visible; }
.lists { display:grid; grid-template-columns: 1fr 1fr; gap: 24px; }
h2 { font-size: 13px; letter-spacing: .08em; text-transform: uppercase; color: var(--muted); margin: 0 0 8px; }
.clues { list-style: none; margin: 0; padding: 0; }
.clues > li { display:flex; gap: 8px; padding: 5px 0; border-bottom: 1px solid var(--panel); }
.cn { font-weight: 700; min-width: 2ch; text-align: right; }
.ans { visibility: hidden; font-size: 12px; letter-spacing: .1em; color: var(--accent); font-weight: 600; }
.alts { display:none; margin: 4px 0 0; padding-left: 16px; color: var(--muted); font-size: 13px; }
body.editor .alts { display:block; }
.freq { font-size: 11px; letter-spacing: 0; font-weight: 500; color: var(--muted); margin-left: 6px; }
.freq.rare, .freq.less-common { color: var(--accent); }
.flag { font-size: 11px; text-transform: uppercase; letter-spacing: .06em; color: var(--bg); background: var(--accent); padding: 1px 6px; border-radius: 4px; }
@media (max-width: 760px) { .layout, .lists { grid-template-columns: 1fr; } }
@media print { .controls { display:none; } }
</style>
</head>
<body>
<main>
<h1>${esc(ipuz.title)}</h1>
<div class="meta">${meta}</div>
<div class="controls">
  <button onclick="document.body.classList.toggle('show')">Show / hide answers</button>
  <button onclick="document.body.classList.toggle('editor')">Show / hide alternate clues</button>
</div>
<div class="layout">
  <div class="grid">${cells}</div>
  <div class="lists">${clueSection("Across")}${clueSection("Down")}</div>
</div>
</main>
</body>
</html>
`;
}
