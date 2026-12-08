// The Me tab shows your streak and totals.
//   node tests/e2e-my-stats.cjs <screenshot folder>
const { chromium, devices } = require('playwright');
const { execSync } = require('child_process');
const { createClient } = require('@supabase/supabase-js');
const BASE = process.env.BASE || 'http://localhost:8081', OUT = process.argv[2] || '.';
const run = Date.now().toString(36);
const status = JSON.parse(execSync('npx supabase status -o json', { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }));
const sql = (q) => execSync(`psql "${status.DB_URL}" -tA -v ON_ERROR_STOP=1`, { input: q, encoding: 'utf8' }).trim();
const errs = [];

(async () => {
  const c = createClient(status.API_URL, status.ANON_KEY, { auth: { persistSession: false } });
  const email = `stats-${run}@example.com`;
  const { data } = await c.auth.signUp({ email, password: 'correct-horse-battery', options: { data: { display_name: `Stat ${run}` } } });
  const id = data.user.id;
  sql(`update profiles set time_zone = 'UTC' where id = '${id}'`);
  const puzzle = sql(`select id from puzzles where size = 15 limit 1`);
  for (const [d, m] of [[1, 14], [2, 11], [3, 19], [10, 9]])
    sql(`insert into games (puzzle_id, started_by, paid_with, started_at, completed_at) values ('${puzzle}', '${id}', 'free', now() - interval '${d} days' - interval '${m} minutes', now() - interval '${d} days')`);

  const b = await chromium.launch();
  const { defaultBrowserType, ...iphone } = devices['iPhone 13'];
  const p = await (await b.newContext(iphone)).newPage();
  p.on('pageerror', (e) => errs.push(e.message));
  await p.goto(BASE + '/', { waitUntil: 'load' });
  await p.getByTestId('email').fill(email); await p.getByTestId('password').fill('correct-horse-battery'); await p.getByTestId('submit').click();
  await p.getByTestId('choice-easy').waitFor({ timeout: 30000 });
  await p.goto(BASE + '/me', { waitUntil: 'load' });
  const days = p.getByTestId('streak-days').filter({ visible: true }).first();
  await days.waitFor({ timeout: 15000 });
  const text = await days.innerText();
  if (text !== '3 day streak') throw new Error('streak says: ' + text);
  const solved = await p.getByTestId('stat-solved').filter({ visible: true }).first().innerText();
  if (solved !== '4') throw new Error('solved: ' + solved);
  console.log(`✓ "${text}", ${solved} puzzles; "${await p.getByTestId('stat-fastest').filter({ visible: true }).first().innerText()}"`);
  await p.screenshot({ path: `${OUT}/my-stats.png` });
  console.log(errs.length ? 'ERRORS:\n' + errs.join('\n') : 'No page errors');
  await b.close();
})().catch((e) => { console.error('FAILED', e.message.split('\n')[0]); console.log(errs.join('\n')); process.exit(1); });
