// Offline play in the browser: puzzles download, a puzzle started with no
// connection keeps its letters, and they sync (with points) once back online.
const { chromium } = require('playwright');
const { execSync } = require('child_process');
const BASE = process.env.BASE || 'http://localhost:8081', OUT = process.argv[2];
const run = Date.now().toString(36);
const errs = [];
const status = JSON.parse(execSync('npx supabase status -o json', { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }));
const sql = (q) => execSync(`psql "${status.DB_URL}" -tA -v ON_ERROR_STOP=1`, { input: q, encoding: 'utf8' }).trim();

(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
  const p = await ctx.newPage();
  p.on('pageerror', (e) => errs.push(e.message));
  const out = [];

  await p.goto(BASE + '/', { waitUntil: 'networkidle' });
  await p.getByTestId('switch-mode').click(); await p.getByTestId('name').fill('Flyer'); await p.getByTestId('email').fill(`flyer-${run}@example.com`);
  await p.getByTestId('password').fill('correct-horse-battery'); await p.getByTestId('submit').click();
  // Wait for the download to land on the device.
  await p.waitForFunction(() => Object.keys(localStorage).some((k) => k.startsWith('offline:v1:') && JSON.parse(localStorage.getItem(k)).puzzles.length > 0), null, { timeout: 30000 });
  out.push('online: puzzles downloaded for offline play');
  await p.screenshot({ path: `${OUT}/offline-1-online.png` });

  // Wheels up.
  await ctx.setOffline(true);
  await p.getByText("You're offline").waitFor({ timeout: 30000 });
  await p.screenshot({ path: `${OUT}/offline-2-home.png` });
  await p.getByTestId('offline-start-easy').click();
  await p.getByTestId('grid').waitFor({ timeout: 20000 });
  const localUrl = p.url();
  out.push('started offline at ' + localUrl.replace(BASE, ''));
  await p.keyboard.type('ABCDE');
  await p.waitForTimeout(500);
  await p.screenshot({ path: `${OUT}/offline-3-board.png` });
  out.push('offline note: ' + (await p.getByTestId('offline-note').innerText()));

  // Landed.
  await ctx.setOffline(false);
  await p.waitForURL((u) => !u.toString().includes('local-'), { timeout: 60000 });
  const gameId = p.url().split('/game/')[1];
  out.push('synced as game ' + gameId);
  await p.waitForTimeout(1500);
  await p.screenshot({ path: `${OUT}/offline-4-synced.png` });
  const filled = sql(`select count(*) from game_cells where game_id = '${gameId}'`);
  const offlineEntries = sql(`select count(*) from cell_entries where game_id = '${gameId}' and offline`);
  const paid = sql(`select paid_with from games where id = '${gameId}'`);
  out.push(`server has ${filled} letters, ${offlineEntries} offline entries, paid with ${paid}`);

  // Losing the connection partway through a game that's on the server.
  await ctx.setOffline(true);
  await p.getByTestId('offline-note').waitFor({ timeout: 30000 });
  await p.keyboard.type('FG');
  await ctx.setOffline(false);
  let after = '';
  // (The board reopens at the first square, so F and G replace the first two letters.)
  for (let i = 0; i < 60 && after !== '7'; i++) {
    await p.waitForTimeout(1000);
    after = sql(`select count(*) from cell_entries where game_id = '${gameId}' and offline`);
  }
  const letters = sql(`select string_agg(letter, '' order by idx) from game_cells where game_id = '${gameId}'`);
  out.push(`after 2 more letters offline in the same game: ${after} offline entries, board reads ${letters}`);
  await p.screenshot({ path: `${OUT}/offline-5-resynced.png` });

  console.log(out.join('\n'));
  console.log(errs.length ? 'ERRORS:\n' + errs.join('\n') : 'No page errors');
  await b.close();
  if (filled !== '5' || after !== '7') process.exit(1);
})().catch((e) => { console.error('FAILED', e.message.split('\n')[0]); console.log(errs.join('\n')); process.exit(1); });
