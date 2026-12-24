// Solve replay: two friends finish a group puzzle (each typing whole words),
// then one opens "Watch the solve" from the Solved! card and sees the grid
// fill in again in their two colors, with pause, speed and skip controls.
//   node tests/e2e-watch.cjs <screenshot folder>
const { chromium, devices } = require('playwright');
const { execSync } = require('child_process');
const { createClient } = require('@supabase/supabase-js');
const BASE = process.env.BASE || 'http://localhost:8081', OUT = process.argv[2] || '.';
const run = Date.now().toString(36);
const status = JSON.parse(execSync('npx supabase status -o json', { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }));
const sql = (q) => execSync(`psql "${status.DB_URL}" -tA -v ON_ERROR_STOP=1`, { input: q, encoding: 'utf8' }).trim();
const errs = [];
const vis = (l) => l.filter({ visible: true }).first();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function user(name) {
  const c = createClient(status.API_URL, status.ANON_KEY, { auth: { persistSession: false } });
  const email = `watch-${name}-${run}@example.com`;
  const { data } = await c.auth.signUp({ email, password: 'correct-horse-battery', options: { data: { display_name: `${name[0].toUpperCase()}${name.slice(1)}` } } });
  return { c, id: data.user.id, email };
}

(async () => {
  const ana = await user('ana'), ben = await user('ben');
  const { data: group } = await ana.c.rpc('create_group', { group_name: `Watch ${run}` });
  sql(`insert into group_members (group_id, user_id) values ('${group.id}', '${ben.id}')`);
  const { data: game } = await ana.c.rpc('start_game', { g: group.id, want_difficulty: 'easy' });
  const pz = await ana.c.from('puzzles').select('clues').eq('id', game.puzzle_id).single();
  const sol = sql(`select solution from puzzle_solutions where puzzle_id = '${game.puzzle_id}'`);
  const n = Math.round(Math.sqrt(sol.length));
  // Ana takes the across words, Ben fills whatever is left from the downs.
  const filled = new Set();
  for (const clue of pz.data.clues.across.slice(0, 12)) {
    for (const [r, c] of clue.cells) {
      const idx = r * n + c;
      if (filled.has(idx)) continue;
      filled.add(idx);
      await ana.c.from('game_cells').insert({ game_id: game.id, idx, letter: sol[idx] });
    }
    await sleep(60);
  }
  const rest = [...sol].map((ch, i) => (ch === '#' || filled.has(i) ? null : i)).filter((i) => i !== null);
  for (let k = 0; k < rest.length; k += 6) {
    await ben.c.from('game_cells').insert(rest.slice(k, k + 6).map((idx) => ({ game_id: game.id, idx, letter: sol[idx] })));
    await sleep(40);
  }
  if (sql(`select completed_at is not null from games where id = '${game.id}'`) !== 't') throw new Error('not finished');
  console.log(`✓ Ana and Ben finished a group puzzle (${filled.size} + ${rest.length} letters)`);

  const b = await chromium.launch();
  const { defaultBrowserType, ...iphone } = devices['iPhone 13'];
  const p = await (await b.newContext(iphone)).newPage();
  p.on('pageerror', (e) => errs.push(e.message));
  await p.goto(BASE + '/', { waitUntil: 'load' });
  await p.getByTestId('email').fill(ana.email); await p.getByTestId('password').fill('correct-horse-battery'); await p.getByTestId('submit').click();
  await p.waitForTimeout(1500);
  await p.goto(`${BASE}/game/${game.id}`, { waitUntil: 'load' });
  await vis(p.getByTestId('completion-watch')).click();
  await p.waitForURL(/\/watch\//, { timeout: 15000 });
  await vis(p.getByTestId('watch-grid')).waitFor({ timeout: 15000 });
  await p.waitForTimeout(2500);
  await vis(p.getByTestId('watch-play')).click(); // pause mid-way
  await p.waitForTimeout(100);
  const mid = await vis(p.getByTestId('watch-progress')).innerText();
  console.log(`✓ playing, paused at "${mid}" · ${await vis(p.getByTestId('watch-clock')).innerText()}`);
  await p.screenshot({ path: `${OUT}/watch-mid.png` });
  await p.waitForTimeout(800);
  if ((await vis(p.getByTestId('watch-progress')).innerText()) !== mid) throw new Error('pause did not hold');
  console.log('✓ pause holds');
  await vis(p.getByTestId('watch-speed-4')).click();
  await vis(p.getByTestId('watch-end')).click();
  const end = await vis(p.getByTestId('watch-progress')).innerText();
  const [shown, total] = end.split(' ')[0] === end ? [0, 0] : end.match(/\d+/g).map(Number);
  if (shown !== total) throw new Error(`skip to end: ${end}`);
  const anaCount = await vis(p.getByTestId(`watch-count-${ana.id}`)).innerText();
  const benCount = await vis(p.getByTestId(`watch-count-${ben.id}`)).innerText();
  if (anaCount !== `${filled.size} letters` || benCount !== `${rest.length} letters`) throw new Error(`counts ${anaCount} / ${benCount}`);
  console.log(`✓ skip to end: "${end}"; Ana ${anaCount}, Ben ${benCount}`);
  await p.screenshot({ path: `${OUT}/watch-end.png` });

  // Outsiders can't open it.
  const cal = await user('cal');
  const q = await (await b.newContext(iphone)).newPage();
  await q.goto(BASE + '/', { waitUntil: 'load' });
  await q.getByTestId('email').fill(cal.email); await q.getByTestId('password').fill('correct-horse-battery'); await q.getByTestId('submit').click();
  await q.waitForTimeout(1500);
  await q.goto(`${BASE}/watch/${game.id}`, { waitUntil: 'load' });
  await q.getByText(/couldn't find that/i).first().waitFor({ timeout: 15000 });
  console.log(`✓ someone outside the group sees: "${await q.getByText(/couldn't find that/i).first().innerText()}"`);
  console.log(errs.length ? 'ERRORS:\n' + errs.join('\n') : 'No page errors');
  await b.close();
  if (errs.length) process.exit(1);
})().catch((e) => { console.error('FAILED', e.message.split('\n')[0]); console.log(errs.join('\n')); process.exit(1); });
