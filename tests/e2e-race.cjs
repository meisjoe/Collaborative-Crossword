// Race mode: Ana starts a race from the group page; Ben joins from his; each
// sees the other's progress; Ben finishes first and the standings say so.
//   node tests/e2e-race.cjs <screenshot folder>
const { chromium, devices } = require('playwright');
const { execSync } = require('child_process');
const { createClient } = require('@supabase/supabase-js');
const BASE = process.env.BASE || 'http://localhost:8081', OUT = process.argv[2] || '.';
const run = Date.now().toString(36);
const status = JSON.parse(execSync('npx supabase status -o json', { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }));
const sql = (q) => execSync(`psql "${status.DB_URL}" -tA -v ON_ERROR_STOP=1`, { input: q, encoding: 'utf8' }).trim();
const errs = [];
const vis = (l) => l.filter({ visible: true }).first();
const PASSWORD = 'correct-horse-battery';

(async () => {
  const mk = async (name) => {
    const c = createClient(status.API_URL, status.ANON_KEY, { auth: { persistSession: false } });
    const email = `${name.toLowerCase()}-race-${run}@example.com`;
    const { data } = await c.auth.signUp({ email, password: PASSWORD, options: { data: { display_name: `${name} ${run}` } } });
    return { c, id: data.user.id, email, name: `${name} ${run}` };
  };
  const ana = await mk('Ana'), ben = await mk('Ben');
  const { data: prof } = await ana.c.from('profiles').select('friend_code').eq('id', ana.id).single();
  await ben.c.rpc('add_friend_by_code', { code: prof.friend_code });
  const { data: grp } = await ana.c.rpc('create_group', { group_name: 'Speedy', member_ids: [ben.id] });

  const b = await chromium.launch();
  const { defaultBrowserType, ...iphone } = devices['iPhone 13'];
  const open = async (who) => {
    const p = await (await b.newContext(iphone)).newPage();
    p.on('pageerror', (e) => errs.push(`${who.name}: ${e.message}`));
    await p.goto(BASE + '/', { waitUntil: 'load' });
    await p.getByTestId('email').fill(who.email); await p.getByTestId('password').fill(PASSWORD); await p.getByTestId('submit').click();
    await p.getByTestId('choice-easy').waitFor({ timeout: 30000 });
    await p.goto(`${BASE}/group/${grp.id}`, { waitUntil: 'load' });
    return p;
  };
  const p = await open(ana);
  await vis(p.getByText('Easy', { exact: true })).click();
  await vis(p.getByTestId('start-race')).click();
  await p.waitForURL(/\/game\//, { timeout: 15000 });
  const anaGame = p.url().split('/game/')[1].split('?')[0];
  await vis(p.getByTestId('race-strip')).waitFor({ timeout: 15000 });
  const raceId = sql(`select race_id from games where id = '${anaGame}'`);
  console.log('✓ Ana started a race: her board shows the race strip');

  const q = await open(ben);
  await vis(q.getByTestId(`race-${raceId}`)).click();
  await q.waitForURL(/\/game\//, { timeout: 15000 });
  const benGame = q.url().split('/game/')[1].split('?')[0];
  await vis(q.getByTestId('grid')).waitFor({ timeout: 20000 });
  console.log('✓ Ben joined from the group page');

  const pz = sql(`select puzzle_id from games where id = '${benGame}'`);
  const sol = sql(`select solution from puzzle_solutions where puzzle_id = '${pz}'`);
  const open_ = [...sol].map((ch, i) => (ch === '#' ? null : i)).filter((i) => i !== null);
  // Ana types a few letters on her own board.
  await p.keyboard.type(open_.slice(0, 3).map((i) => sol[i]).join(''));
  await p.waitForTimeout(3000); // solo boards back up letters periodically; give it a moment
  // Ben's board: everything but one square from the server, then he types the last.
  sql(`insert into game_cells (game_id, idx, letter, filled_by) values ${open_.slice(1).map((i) => `('${benGame}', ${i}, '${sol[i]}', '${ben.id}')`).join(',')}`);
  await q.reload({ waitUntil: 'load' });
  await vis(q.getByTestId(`cell-${open_[0]}`)).click();
  await q.keyboard.type(sol[open_[0]]);
  await vis(q.getByTestId('completion-race')).waitFor({ timeout: 20000 });
  await q.waitForFunction(() => [...document.querySelectorAll('[data-testid="completion-race"]')].some((e) => /#1/.test(e.innerText)), null, { timeout: 15000 })
    .catch(async () => { throw new Error('Ben: ' + (await vis(q.getByTestId('completion-race')).innerText())); });
  const label = await vis(q.getByTestId('completion-race')).innerText();
  console.log(`✓ Ben finished: "${label}"`);

  // Ana's strip shows Ben done (full bar) within a few seconds.
  await p.waitForFunction((id) => !!document.querySelector(`[data-testid="race-strip-winner-${id}"]`), ben.id, { timeout: 15000 });
  await p.screenshot({ path: `${OUT}/race-strip.png` });
  await vis(p.getByTestId('race-strip')).click();
  await vis(p.getByTestId(`racer-${ben.id}`)).waitFor({ timeout: 15000 });
  const benRow = await vis(p.getByTestId(`racer-${ben.id}`)).innerText();
  if (!/#1/.test(benRow)) throw new Error('standings: ' + benRow);
  console.log(`✓ Ana's race page: "${benRow.replace(/\n/g, ' ')}" / "${(await vis(p.getByTestId(`racer-${ana.id}`)).innerText()).replace(/\n/g, ' ')}"`);
  await p.screenshot({ path: `${OUT}/race-page.png` });
  console.log(errs.length ? 'ERRORS:\n' + errs.join('\n') : 'No page errors');
  await b.close();
})().catch((e) => { console.error('FAILED', e.message.split('\n')[0], (e.stack.match(/e2e-race.cjs:(\d+)/) || [])[1]); console.log(errs.join('\n')); process.exit(1); });
