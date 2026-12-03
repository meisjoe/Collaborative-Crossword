// Group puzzles: activity dots show each player's initial (skipping "The"),
// and a gauge just below ranks potential points, leader on the left.
//   node tests/e2e-gauge.cjs <screenshot folder>
const { chromium } = require('playwright');
const { execSync } = require('child_process');
const { createClient } = require('@supabase/supabase-js');
const BASE = process.env.BASE || 'http://localhost:8081', OUT = process.argv[2] || '.';
const run = Date.now().toString(36);
const status = JSON.parse(execSync('npx supabase status -o json', { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }));
const sql = (q) => execSync(`psql "${status.DB_URL}" -tA -v ON_ERROR_STOP=1`, { input: q, encoding: 'utf8' }).trim();
const errs = [];
const step = (s) => console.log('✓', s);

(async () => {
  const mk = async (name) => {
    const c = createClient(status.API_URL, status.ANON_KEY, { auth: { persistSession: false } });
    const email = `g${Math.random().toString(36).slice(2, 7)}-${run}@example.com`;
    const { data } = await c.auth.signUp({ email, password: 'correct-horse-battery', options: { data: { display_name: name } } });
    return { c, id: data.user.id, email, name };
  };
  const me = await mk('Maya'), rival = await mk('The Riddler'), pal = await mk('Ana');
  const { data: prof } = await me.c.from('profiles').select('friend_code').eq('id', me.id).single();
  for (const u of [rival, pal]) await u.c.rpc('add_friend_by_code', { code: prof.friend_code });
  const { data: grp } = await me.c.rpc('create_group', { group_name: 'Rivals', member_ids: [rival.id, pal.id] });
  const { data: game } = await me.c.rpc('start_game', { g: grp.id, want_size: 15, want_difficulty: 'easy' });
  const sol = sql(`select solution from puzzle_solutions where puzzle_id = '${game.puzzle_id}'`);
  const across = JSON.parse(sql(`select json_agg(cells order by number) from puzzle_words where puzzle_id = '${game.puzzle_id}' and dir = 'across'`));
  const fill = async (u, words) => {
    const { error } = await u.c.from('game_cells').upsert(words.flat().map((i) => ({ game_id: game.id, idx: i, letter: sol[i] })));
    if (error) throw error;
  };
  // The Riddler fills four across words, Ana one, Maya one (in the browser).
  await fill(rival, across.slice(1, 5));
  await fill(pal, across.slice(5, 6));

  const b = await chromium.launch();
  const p = await (await b.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 })).newPage();
  p.on('pageerror', (e) => errs.push(e.message));
  await p.goto(BASE + '/', { waitUntil: 'load' });
  await p.getByTestId('email').fill(me.email); await p.getByTestId('password').fill('correct-horse-battery'); await p.getByTestId('submit').click();
  await p.getByTestId('choice-easy').waitFor({ timeout: 30000 });
  await p.goto(`${BASE}/game/${game.id}`, { waitUntil: 'load' });
  await p.getByTestId('grid').filter({ visible: true }).first().waitFor({ timeout: 20000 });
  await p.waitForTimeout(1500);
  const dots = [];
  for (const u of [me, rival, pal]) dots.push(`${u.name}: "${await p.getByTestId(`dot-${u.id}`).innerText()}"`);
  step(`dots: ${dots.join(', ')}`);
  if ((await p.getByTestId(`dot-${rival.id}`).innerText()) !== 'R') throw new Error('"The Riddler" should show R');

  await p.getByTestId('potential-gauge').waitFor({ timeout: 10000 });
  step(`gauge: "${(await p.getByTestId('potential-gauge').innerText()).replace(/\n+/g, ' ')}"`);
  if (!/You're \d+ behind The Riddler/.test(await p.getByTestId('potential-leader').innerText())) throw new Error('expected a gap to the leader');
  await p.screenshot({ path: `${OUT}/gauge-phone.png` });

  // Maya types a word: her share grows, the leader stays on the left.
  // (1-Across is already selected; clicking it again would switch to Down.)
  for (const i of across[0]) await p.keyboard.type(sol[i]);
  await p.waitForTimeout(800);
  step(`after Maya's word: "${(await p.getByTestId('potential-gauge').innerText()).replace(/\n+/g, ' ')}"`);
  if (!/Maya|M/.test(await p.getByTestId('potential-gauge').innerText())) throw new Error("Maya's word should count");
  await p.screenshot({ path: `${OUT}/gauge-phone-2.png` });
  const firstPlace = await p.getByTestId('potential-0').innerText();
  if (!firstPlace.includes('R')) throw new Error(`leader should be first, got "${firstPlace}"`);
  console.log(errs.length ? 'ERRORS:\n' + errs.join('\n') : 'No page errors');
  await b.close();
})().catch((e) => { console.error('FAILED', e.message.split('\n')[0]); console.log(errs.join('\n')); process.exit(1); });
