// Puzzle archive and favorites: finish a puzzle, star it on the Solved! card,
// find it in Me → Puzzle archive (and Favorites), then play it again (a free
// replay with no points).
//   node tests/e2e-archive.cjs <screenshot folder>
const { chromium, devices } = require('playwright');
const { execSync } = require('child_process');
const { createClient } = require('@supabase/supabase-js');
const BASE = process.env.BASE || 'http://localhost:8081', OUT = process.argv[2] || '.';
const run = Date.now().toString(36);
const status = JSON.parse(execSync('npx supabase status -o json', { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }));
const sql = (q) => execSync(`psql "${status.DB_URL}" -tA -v ON_ERROR_STOP=1`, { input: q, encoding: 'utf8' }).trim();
const errs = [];
const vis = (l) => l.filter({ visible: true }).first();

async function finish(p, gameId, me) {
  await vis(p.getByTestId('grid')).waitFor({ timeout: 20000 });
  const pz = sql(`select puzzle_id from games where id = '${gameId}'`);
  const sol = sql(`select solution from puzzle_solutions where puzzle_id = '${pz}'`);
  const open = [...sol].map((ch, i) => (ch === '#' ? null : i)).filter((i) => i !== null);
  sql(`insert into game_cells (game_id, idx, letter, filled_by) values ${open.slice(1).map((i) => `('${gameId}', ${i}, '${sol[i]}', '${me}')`).join(',')}`);
  await p.reload({ waitUntil: 'load' });
  await vis(p.getByTestId(`cell-${open[0]}`)).click();
  await p.keyboard.type(sol[open[0]]);
  await vis(p.getByTestId('completion')).waitFor({ timeout: 20000 });
}

(async () => {
  const c = createClient(status.API_URL, status.ANON_KEY, { auth: { persistSession: false } });
  const email = `archive-${run}@example.com`;
  const { data } = await c.auth.signUp({ email, password: 'correct-horse-battery', options: { data: { display_name: `Archie ${run}` } } });
  const me = data.user.id;
  await c.auth.signInWithPassword({ email, password: 'correct-horse-battery' });
  const { data: gm } = await c.rpc('start_game', { want_difficulty: 'easy' });

  const b = await chromium.launch();
  const { defaultBrowserType, ...iphone } = devices['iPhone 13'];
  const p = await (await b.newContext(iphone)).newPage();
  p.on('pageerror', (e) => errs.push(e.message));
  await p.goto(BASE + '/', { waitUntil: 'load' });
  await p.getByTestId('email').fill(email); await p.getByTestId('password').fill('correct-horse-battery'); await p.getByTestId('submit').click();
  await p.waitForTimeout(1500);
  await p.goto(`${BASE}/game/${gm.id}`, { waitUntil: 'load' });
  await finish(p, gm.id, me);
  const star = vis(p.getByTestId('completion-favorite'));
  await star.waitFor({ timeout: 15000 });
  await star.click();
  for (let i = 0; i < 25 && sql(`select count(*) from puzzle_favorites where user_id = '${me}'`) !== '1'; i++) await p.waitForTimeout(200);
  if (sql(`select count(*) from puzzle_favorites where user_id = '${me}'`) !== '1') throw new Error('star not saved');
  console.log('✓ starred the puzzle on the Solved! card');
  await p.screenshot({ path: `${OUT}/archive-star.png` });

  await p.goto(`${BASE}/me`, { waitUntil: 'load' });
  await vis(p.getByTestId('open-archive')).click();
  const row = vis(p.getByTestId(`archive-${gm.id}`));
  await row.waitFor({ timeout: 15000 });
  console.log(`✓ archive row: "${(await vis(p.getByTestId(`archive-info-${gm.id}`)).innerText())}"`);
  await p.screenshot({ path: `${OUT}/archive-list.png` });
  await vis(p.getByTestId('archive-filter-favorites')).click();
  await vis(p.getByTestId(`archive-${gm.id}`)).waitFor({ timeout: 15000 });
  console.log('✓ it shows under Favorites');
  await vis(p.getByTestId('archive-filter-all')).click();
  await vis(p.getByTestId(`archive-replay-${gm.id}`)).click();
  await p.waitForURL((u) => /\/game\//.test(u.href) && !u.href.includes(gm.id), { timeout: 15000 });
  const again = p.url().split('/game/')[1].split('?')[0];
  if (sql(`select paid_with from games where id = '${again}'`) !== 'replay') throw new Error('not a replay');
  console.log(`✓ Play again opened a fresh replay: "${await p.title()}"`);
  await finish(p, again, me);
  await vis(p.getByTestId('replay-note')).waitFor({ timeout: 15000 });
  if (await p.getByTestId('game-points').filter({ visible: true }).count()) throw new Error('replay shows points');
  await p.waitForTimeout(1200);
  console.log(`✓ finished the replay: "${await vis(p.getByTestId('replay-note')).innerText()}", no points shown`);
  await p.screenshot({ path: `${OUT}/archive-replay-done.png` });
  console.log(errs.length ? 'ERRORS:\n' + errs.join('\n') : 'No page errors');
  await b.close();
  if (errs.length) process.exit(1);
})().catch((e) => { console.error('FAILED', e.message.split('\n')[0]); console.log(errs.join('\n')); process.exit(1); });
