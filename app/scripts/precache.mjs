// After `expo export -p web`: list the app's files in sw.js so the service
// worker saves them all on install. Usage: node scripts/precache.mjs dist
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";

const dist = process.argv[2] ?? "dist";
// The path the site is served under (e.g. /Collaborative-Crossword), if any.
const base = (process.env.EXPO_PUBLIC_BASE_URL || "").replace(/\/$/, "");
const files = [];
const walk = (dir) => {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p);
    else files.push("/" + relative(dist, p).split("\\").join("/"));
  }
};
walk(dist);
const list = files.filter((f) => f !== "/sw.js" && f !== "/index.html" && f !== "/metadata.json").sort();
const hash = createHash("sha256");
for (const f of list) hash.update(f);
hash.update(readFileSync(join(dist, "index.html")));
const swPath = join(dist, "sw.js");
const sw = readFileSync(swPath, "utf8")
  .replace('const VERSION = "dev";', `const VERSION = "${hash.digest("hex").slice(0, 12)}";`)
  .replace("[/*PRECACHE*/]", JSON.stringify(list.map((f) => base + f)));
writeFileSync(swPath, sw);
// Static hosts (GitHub Pages) answer unknown paths with 404.html: make that the
// app too, so links like /group/123 open it.
writeFileSync(join(dist, "404.html"), readFileSync(join(dist, "index.html")));
console.log(`sw.js: ${list.length} files saved for offline use`);
