// Accessibility: screen reader labels on grid squares, a high-contrast theme,
// and color-blind-safe letter colors (Me → Appearance).
//   node tests/e2e-accessibility.cjs <screenshot folder>
const { chromium, devices } = require('playwright');
const { execSync } = require('child_process');
const { createClient } = require('@supabase/supabase-js');
const BASE = process.env.BASE || 'http://localhost:8081', OUT = process.argv[2] || '.';
const run = Date.now().toString(36);
const status = JSON.parse(execSync('npx supabase status -o json', { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }));
const sql = (q) => execSync(`psql "${status.DB_URL}" -tA -v ON_ERROR_STOP=1`, { input: q, encoding: 'utf8' }).trim();
const errs = [];
const vis = (l) => l.filter({ visible: true }).first();
const SAFE_LIGHT = ['#d55e00', '#007a5a', '#aa3377', '#8a6100', '#4b2a8f', '#0072b2', '#000000', '#5e5e5e'];
const hex = (rgb) => '#' + rgb.match(/\d+/g).slice(0, 3).map((x) => Number(x).toString(16).padStart(2, '0')).join('');

async function user(name) {
  const c = createClient(status.API_URL, status.ANON_KEY, { auth: { persistSession: false } });
  const email = `a11y-${name}-${run}@example.com`;
  const { data } = await c.auth.signUp({ email, password: 'correct-horse-battery', options: { data: { display_name: `${name[0].toUpperCase()}${name.slice(1)}` } } });
  return { c, id: data.user.id, email };
}

(async () => {
  const ana = await user('ana'), ben = await user('ben');
  const { data: group } = await ana.c.rpc('create_group', { group_name: `A11y ${run}` });
  sql(`insert into group_members (group_id, user_id) values ('${group.id}', '${ben.id}')`);
  const { data: game } = await ana.c.rpc('start_game', { g: group.id, want_difficulty: 'easy' });
  const pz = await ana.c.from('puzzles').select('clues, size').eq('id', game.puzzle_id).single();
  const sol = sql(`select solution from puzzle_solutions where puzzle_id = '${game.puzzle_id}'`);
  const n = pz.data.size;
  const first = pz.data.clues.across[0];
  const [r0, c0] = first.cells[0], [r1, c1] = first.cells[1];
  const typed = r0 * n + c0, shown = r1 * n + c1;
  await ben.c.from('game_cells').insert({ game_id: game.id, idx: typed, letter: sol[typed] });
  sql(`insert into game_cells (game_id, idx, letter, filled_by, revealed) values ('${game.id}', ${shown}, '${sol[shown]}', '${ana.id}', true)`);
  const benColor = sql(`select color from group_members where group_id = '${group.id}' and user_id = '${ben.id}'`);

  const b = await chromium.launch();
  const { defaultBrowserType, ...iphone } = devices['iPhone 13'];
  const p = await (await b.newContext(iphone)).newPage();
  p.on('pageerror', (e) => errs.push(e.message));
  await p.goto(BASE + '/', { waitUntil: 'load' });
  await p.getByTestId('email').fill(ana.email); await p.getByTestId('password').fill('correct-horse-battery'); await p.getByTestId('submit').click();
  await p.waitForTimeout(1500);
  await p.goto(`${BASE}/game/${game.id}`, { waitUntil: 'load' });
  const cell = vis(p.getByTestId(`cell-${typed}`));
  await cell.waitFor({ timeout: 15000 });
  await p.waitForTimeout(800);

  const label = await cell.getAttribute('aria-label');
  const want = [`Row ${r0 + 1}, column ${c0 + 1}`, `${first.number} Across`, `Letter ${sol[typed]}, by Ben`];
  for (const w of want) if (!label.includes(w)) throw new Error(`label "${label}" is missing "${w}"`);
  console.log(`✓ square label: "${label}"`);
  await cell.click();
  await p.waitForTimeout(300);
  const selLabel = await cell.getAttribute('aria-label');
  if (!/Selected\. \d+ (Across|Down), \d+ letters: /.test(selLabel)) throw new Error(`selected label "${selLabel}"`);
  console.log(`✓ selected square reads the clue: "...${selLabel.slice(selLabel.indexOf('Selected'))}"`);
  const revLabel = await vis(p.getByTestId(`cell-${shown}`)).getAttribute('aria-label');
  if (!revLabel.includes('revealed')) throw new Error(`revealed label "${revLabel}"`);
  await vis(p.getByTestId(`revealed-${shown}`)).waitFor();
  console.log('✓ revealed square has a corner mark and says "revealed"');
  const blackHidden = await p.evaluate(() => [...document.querySelectorAll('[data-testid="grid"] > div:not([data-testid])')].every((d) => d.getAttribute('aria-hidden') === 'true'));
  if (!blackHidden) throw new Error('black squares are not hidden from screen readers');
  console.log('✓ black squares are skipped by screen readers');

  const letterColor = () => cell.locator('div[dir="auto"]').last().evaluate((e) => getComputedStyle(e).color);
  const before = hex(await letterColor());
  if (before !== benColor.toLowerCase()) throw new Error(`Ben's letter is ${before}, expected his color ${benColor}`);
  console.log(`✓ normally Ben's letter is his chosen color ${before}`);

  await p.goto(`${BASE}/me`, { waitUntil: 'load' });
  await vis(p.getByTestId('color-safe')).click();
  await vis(p.getByTestId('high-contrast')).click();
  await vis(p.getByTestId('color-safe-sample')).waitFor();
  await p.waitForTimeout(400);
  await p.screenshot({ path: `${OUT}/a11y-settings.png` });

  await p.goto(`${BASE}/game/${game.id}`, { waitUntil: 'load' });
  await cell.waitFor({ timeout: 15000 });
  await p.waitForTimeout(800);
  const after = hex(await letterColor());
  if (!SAFE_LIGHT.includes(after)) throw new Error(`color-blind-safe letter is ${after}`);
  console.log(`✓ with color-blind-safe colors, Ben's letter is ${after}`);
  const cellBorder = hex(await cell.evaluate((e) => getComputedStyle(e).borderTopColor));
  if (cellBorder !== '#000000') throw new Error(`high contrast square border ${cellBorder}`);
  console.log('✓ high contrast: squares get black outlines');
  await p.screenshot({ path: `${OUT}/a11y-game.png` });

  // Settings stay after a reload.
  await p.reload({ waitUntil: 'load' });
  await cell.waitFor({ timeout: 15000 });
  await p.waitForTimeout(800);
  if (hex(await letterColor()) !== after) throw new Error('setting not kept after reload');
  console.log('✓ settings are kept on this device');

  console.log(errs.length ? 'ERRORS:\n' + errs.join('\n') : 'No page errors');
  await b.close();
  if (errs.length) process.exit(1);
})().catch((e) => { console.error('FAILED', e.message.split('\n')[0]); console.log(errs.join('\n')); process.exit(1); });
