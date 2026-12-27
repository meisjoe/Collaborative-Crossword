// The group page shows its puzzle in progress at the top, with how full it is
// and a Continue button, and doesn't list it again below.
//   node tests/e2e-group-active.cjs <screenshot folder>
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
  const email = `active-${run}@example.com`;
  const { data: u } = await c.auth.signUp({ email, password: 'correct-horse-battery', options: { data: { display_name: 'Lou' } } });
  const { data: g } = await c.rpc('create_group', { group_name: `Puzzle pals ${run}` });
  // An older solved puzzle and one in progress with a few letters in.
  const [p1, p2] = sql(`select id from puzzles where size = 15 and published limit 2`).split('\n');
  const old = sql(`insert into games (puzzle_id, group_id, started_by, started_at, completed_at, paid_with) values ('${p1}', '${g.id}', '${u.user.id}', now() - interval '2 days', now() - interval '2 days', 'free') returning id`).split('\n')[0];
  const game = sql(`insert into games (puzzle_id, group_id, started_by, paid_with) values ('${p2}', '${g.id}', '${u.user.id}', 'free') returning id`).split('\n')[0];
  sql(`insert into game_cells (game_id, idx, letter, filled_by)
       select '${game}', i - 1, substr(s.solution, i, 1), '${u.user.id}'
       from puzzle_solutions s, generate_series(1, length(s.solution)) i
       where s.puzzle_id = '${p2}' and substr(s.solution, i, 1) <> '#' and i < 60`);

  const b = await chromium.launch();
  const { defaultBrowserType, ...iphone } = devices['iPhone 13'];
  const p = await (await b.newContext(iphone)).newPage();
  p.on('pageerror', (e) => errs.push(e.message));
  await p.goto(BASE + '/', { waitUntil: 'load' });
  await p.getByTestId('email').fill(email); await p.getByTestId('password').fill('correct-horse-battery'); await p.getByTestId('submit').click();
  await p.waitForTimeout(2500);
  await p.goto(`${BASE}/group/${g.id}`, { waitUntil: 'load' });
  const card = vis(p.getByTestId('active-puzzle'));
  await card.waitFor({ timeout: 20000 });
  const text = (await card.innerText()).replace(/\s+/g, ' ');
  if (!/Puzzle in progress/i.test(text) || !/\d+% filled/.test(text) || !/Continue/.test(text)) throw new Error(`card: ${text}`);
  console.log(`✓ in-progress card: ${text.slice(0, 110)}`);
  if (await p.getByTestId(`group-game-${game}`).count()) throw new Error('active puzzle listed twice');
  if (!(await vis(p.getByTestId(`group-game-${old}`)).isVisible())) throw new Error('solved puzzle missing');
  console.log('✓ not listed again; the solved one is under "Earlier puzzles"');
  await card.screenshot({ path: `${OUT}/group-active.png` });
  await card.click();
  await p.waitForURL(new RegExp(`/game/${game}`), { timeout: 10000 });
  console.log('✓ Continue opens the puzzle');

  console.log(errs.length ? 'ERRORS:\n' + errs.join('\n') : 'No page errors');
  await b.close();
  if (errs.length) throw new Error('page errors');
})().catch((e) => { console.error('FAILED', e.message.split('\n')[0]); process.exitCode = 1; })
  .finally(() => process.exit(process.exitCode ?? 0));
