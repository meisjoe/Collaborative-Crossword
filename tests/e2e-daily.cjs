// The daily puzzle card on the Play tab: play it, finish it, see your place on
// the daily leaderboard.
//   node tests/e2e-daily.cjs <screenshot folder>
const { chromium, devices } = require('playwright');
const { execSync } = require('child_process');
const { createClient } = require('@supabase/supabase-js');
const BASE = process.env.BASE || 'http://localhost:8081', OUT = process.argv[2] || '.';
const run = Date.now().toString(36);
const status = JSON.parse(execSync('npx supabase status -o json', { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }));
const sql = (q) => execSync(`psql "${status.DB_URL}" -tA -v ON_ERROR_STOP=1`, { input: q, encoding: 'utf8' }).trim();
const errs = [];
const vis = (l) => l.filter({ visible: true }).first();

(async () => {
  const c = createClient(status.API_URL, status.ANON_KEY, { auth: { persistSession: false } });
  const email = `daily-${run}@example.com`;
  const { data } = await c.auth.signUp({ email, password: 'correct-horse-battery', options: { data: { display_name: `Daisy ${run}` } } });
  const me = data.user.id;

  const b = await chromium.launch();
  const { defaultBrowserType, ...iphone } = devices['iPhone 13'];
  const p = await (await b.newContext(iphone)).newPage();
  p.on('pageerror', (e) => errs.push(e.message));
  await p.goto(BASE + '/', { waitUntil: 'load' });
  await p.getByTestId('email').fill(email); await p.getByTestId('password').fill('correct-horse-battery'); await p.getByTestId('submit').click();
  await vis(p.getByTestId('daily-play')).waitFor({ timeout: 30000 });
  console.log(`✓ Play tab: "${await vis(p.getByTestId('daily-status')).innerText()}"`);
  await p.screenshot({ path: `${OUT}/daily-card.png` });
  await vis(p.getByTestId('daily-play')).click();
  await p.waitForURL(/\/game\//, { timeout: 15000 });
  const gameId = p.url().split('/game/')[1].split('?')[0];
  await vis(p.getByTestId('grid')).waitFor({ timeout: 20000 });
  console.log(`✓ opened today's daily: "${await p.title()}"`);
  // Fill all but one square from the server side, type the last one.
  const pz = sql(`select puzzle_id from games where id = '${gameId}'`);
  const sol = sql(`select solution from puzzle_solutions where puzzle_id = '${pz}'`);
  const open = [...sol].map((ch, i) => (ch === '#' ? null : i)).filter((i) => i !== null);
  const last = open[0];
  sql(`insert into game_cells (game_id, idx, letter, filled_by) values ${open.slice(1).map((i) => `('${gameId}', ${i}, '${sol[i]}', '${me}')`).join(',')}`);
  await p.reload({ waitUntil: 'load' });
  await vis(p.getByTestId(`cell-${last}`)).click();
  await p.keyboard.type(sol[last]);
  await vis(p.getByTestId('completion-daily')).waitFor({ timeout: 20000 });
  console.log('✓ finished: the card offers the daily leaderboard');
  await vis(p.getByTestId('completion-daily')).click();
  await vis(p.getByTestId(`daily-row-${me}`)).waitFor({ timeout: 15000 });
  console.log(`✓ leaderboard: "${(await vis(p.getByTestId(`daily-row-${me}`)).innerText()).replace(/\n/g, ' ')}"`);
  console.log(`✓ card now: "${await vis(p.getByTestId('daily-status')).innerText()}"`);
  await p.screenshot({ path: `${OUT}/daily-board.png` });
  console.log(errs.length ? 'ERRORS:\n' + errs.join('\n') : 'No page errors');
  await b.close();
})().catch((e) => { console.error('FAILED', e.message.split('\n')[0]); console.log(errs.join('\n')); process.exit(1); });
