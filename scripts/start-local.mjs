// Run the whole app on this computer, for phones, tablets and laptops on the
// same Wi-Fi to use.
//
//   npm run local                       (from the project folder)
//   npm run local -- --ip 192.168.1.20  (if it picks the wrong network address)
//   npm run local -- --dev              (live-reloading dev server instead of a build)
//
// It starts the database and sign-in server (Docker), points the app at this
// computer's network address (so other devices can reach the database, not
// just this one), loads starter puzzles, keeps the puzzle worker making more,
// and serves the web app. Ctrl-C stops the app and worker; the database keeps
// running (`npx supabase stop` to stop it).
//
// Needs: Docker Desktop (running), Node.js 20 or newer.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import { execSync, spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const app = path.join(root, "app");
const args = process.argv.slice(2);
const arg = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
const dev = args.includes("--dev");
const WEB_PORT = Number(arg("--port") ?? (dev ? 8081 : 8080));
const children = [];

const say = (msg) => console.log(`\n\x1b[1m▸ ${msg}\x1b[0m`);
const fail = (msg) => {
  console.error(`\n\x1b[31m✖ ${msg}\x1b[0m\n`);
  process.exit(1);
};
const run = (cmd, cwd = root, env = process.env) => execSync(cmd, { cwd, stdio: "inherit", env, shell: true });

// ---------------------------------------------------------------- checks

const nodeMajor = Number(process.versions.node.split(".")[0]);
if (nodeMajor < 20) fail(`Node.js 20 or newer is needed (this is ${process.versions.node}). Get it from nodejs.org.`);
try {
  execSync("docker info", { stdio: "ignore" });
} catch {
  fail("Docker isn't running. Start Docker Desktop, wait for it to say it's running, then try again.");
}

// ---------------------------------------------------------------- address

/** This computer's address on the local network (Wi-Fi or wired), e.g. 192.168.1.20. */
function lanAddress() {
  const all = Object.entries(os.networkInterfaces())
    .flatMap(([name, list]) => (list ?? []).map((i) => ({ ...i, name })))
    .filter((i) => i.family === "IPv4" && !i.internal)
    // Skip Docker's and VPNs' own virtual networks.
    .filter((i) => !/^(docker|br-|veth|vbox|vmnet|utun|tun|tap|wg|zt|tailscale)/i.test(i.name));
  const rank = (a) => (a.startsWith("192.168.") ? 0 : a.startsWith("10.") ? 1 : /^172\.(1[6-9]|2\d|3[01])\./.test(a) ? 2 : 3);
  return all.map((i) => i.address).sort((a, b) => rank(a) - rank(b))[0];
}
const ip = arg("--ip") ?? lanAddress();
if (!ip) fail("Couldn't find this computer's network address. Are you connected to Wi-Fi? You can also give it: npm run local -- --ip 192.168.1.20");

// ---------------------------------------------------------------- install

if (!fs.existsSync(path.join(root, "node_modules"))) {
  say("Installing tools (first run only)…");
  run("npm install");
}
if (!fs.existsSync(path.join(root, "generator", "node_modules"))) {
  say("Installing the puzzle generator's packages (first run only)…");
  run("npm install", path.join(root, "generator"));
}
if (!fs.existsSync(path.join(app, "node_modules"))) {
  say("Installing the app's packages (first run only)…");
  run("npm install", app);
}

// ---------------------------------------------------------------- database

say("Starting the database and sign-in server (the first time downloads a few GB and takes several minutes)…");
run("npx supabase start");
// The database is only set up from scratch on the first run; after that,
// apply any changes made since (new tables, functions) on every start.
run("npx supabase migration up --local");
const status = JSON.parse(execSync("npx supabase status -o json", { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }));
const apiPort = new URL(status.API_URL).port || "54321";
const apiUrl = `http://${ip}:${apiPort}`;
const key = status.PUBLISHABLE_KEY ?? status.ANON_KEY;

// The app must reach the database at the network address, not "localhost":
// on a phone, localhost is the phone.
const envFile = path.join(app, ".env.local");
const env = `EXPO_PUBLIC_SUPABASE_URL=${apiUrl}\nEXPO_PUBLIC_SUPABASE_KEY=${key}\n`;
if (fs.existsSync(envFile) && fs.readFileSync(envFile, "utf8") !== env && !fs.existsSync(envFile + ".before-local")) {
  fs.copyFileSync(envFile, envFile + ".before-local");
}
fs.writeFileSync(envFile, env);

// ---------------------------------------------------------------- puzzles

const { serviceClient, findIpuz, loadIpuzFile } = await import("./load-puzzles.mjs");
const db = serviceClient();
const { count } = await db.from("puzzles").select("id", { count: "exact", head: true }).eq("published", true);
if ((count ?? 0) < 5) {
  say("Loading starter puzzles…");
  const files = findIpuz(path.join(root, "data", "starter-puzzles"));
  for (const f of files) await loadIpuzFile(db, f);
  console.log(`  ${files.length} puzzles loaded. The puzzle worker makes more in the background.`);
}

// Word counts ("(2 words)") for puzzles loaded before they existed; quick when there's nothing to do.
const { addWordCounts } = await import("./add-word-counts.mjs");
await addWordCounts(db);

// ---------------------------------------------------------------- worker

const prefixed = (label, child) => {
  const out = (d) => d.toString().split("\n").filter(Boolean).forEach((l) => console.log(`  \x1b[2m[${label}] ${l}\x1b[0m`));
  child.stdout?.on("data", out);
  child.stderr?.on("data", out);
  children.push(child);
  return child;
};
say("Starting the puzzle worker (keeps a supply of puzzles at every level)…");
prefixed("puzzles", spawn(process.execPath, [path.join(root, "scripts", "puzzle-worker.mjs")], { cwd: root }));
// Daily puzzle emails (for players who opted in) land in the test mailbox above.
prefixed("email", spawn(process.execPath, [path.join(root, "scripts", "email-worker.mjs")], { cwd: root }));

// ---------------------------------------------------------------- web app

const appEnv = { ...process.env, EXPO_PUBLIC_SUPABASE_URL: apiUrl, EXPO_PUBLIC_SUPABASE_KEY: key, CI: "1" };
if (dev) {
  say("Starting the live-reloading dev server…");
  prefixed("web", spawn("npx", ["expo", "start", "--web", "--port", String(WEB_PORT)], { cwd: app, env: appEnv, shell: true }));
} else {
  say("Building the web app (about a minute)…");
  const dist = path.join(app, "dist");
  fs.rmSync(dist, { recursive: true, force: true });
  run("npx expo export -p web --output-dir dist", app, appEnv);
  run("node scripts/precache.mjs dist", app);
  serve(dist, WEB_PORT);
}

function serve(dir, port) {
  const types = { ".js": "application/javascript", ".html": "text/html", ".css": "text/css", ".png": "image/png", ".ico": "image/x-icon", ".json": "application/json", ".ttf": "font/ttf", ".svg": "image/svg+xml" };
  http
    .createServer((req, res) => {
      let file = path.join(dir, decodeURIComponent((req.url ?? "/").split("?")[0]));
      // Every page is the same single-page app.
      if (!file.startsWith(dir) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(dir, "index.html");
      res.writeHead(200, { "content-type": types[path.extname(file)] ?? "application/octet-stream" });
      fs.createReadStream(file).pipe(res);
    })
    .listen(port, "0.0.0.0");
}

const line = "─".repeat(64);
console.log(`
${line}
  Crossword is running on your network.

  Open on any phone, tablet or computer on the same Wi-Fi:
      \x1b[1mhttp://${ip}:${WEB_PORT}\x1b[0m

  Emails (sign-in codes, password resets) don't go out; read them here:
      http://${ip}:${status.INBUCKET_URL ? new URL(status.INBUCKET_URL).port : "54324"}

  Database admin (this computer only):   ${status.STUDIO_URL ?? "http://127.0.0.1:54323"}
  Make an account an admin:              node scripts/make-admin.mjs you@example.com

  If other devices can't connect, allow incoming connections for Node
  and Docker when your computer asks (or in its firewall settings).
  Ctrl-C stops the app and puzzle worker. \`npx supabase stop\` stops the database.
${line}
`);

const stop = () => {
  for (const c of children) c.kill();
  process.exit(0);
};
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
