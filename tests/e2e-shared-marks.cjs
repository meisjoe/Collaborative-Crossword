// A checked mistake shows crossed out for everyone in the group, also after a
// reload, until someone changes that square.
//   node tests/e2e-shared-marks.cjs <screenshot folder>
const { chromium } = require('playwright');
const { execSync } = require('child_process');
const { createClient } = require('@supabase/supabase-js');
const BASE = process.env.BASE || 'http://localhost:8081', OUT = process.argv[2] || '.';
const run = Date.now().toString(36);
const status = JSON.parse(execSync('npx supabase status -o json', { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }));
const sql = (q) => execSync(`psql "${status.DB_URL}" -tA -v ON_ERROR_STOP=1`, { input: q, encoding: 'utf8' }).trim();
const errs = [];

(async () => {
  const mk = async (n) => {
    const c = createClient(status.API_URL, status.ANON_KEY, { auth: { persistSession: false } });
    const email = `${n}-${run}@example.com`;
    const { data } = await c.auth.signUp({ email, password: 'correct-horse-battery', options: { data: { display_name: n } } });
    return { c, id: data.user.id, email };
  };
  const me = await mk('sam'), friend = await mk('rae');
  const { data: prof } = await me.c.from('profiles').select('friend_code').eq('id', me.id).single();
  await friend.c.rpc('add_friend_by_code', { code: prof.friend_code });
  const { data: grp } = await me.c.rpc('create_group', { group_name: 'Markers', member_ids: [friend.id] });
  const { data: game } = await me.c.rpc('start_game', { g: grp.id, want_size: 15, want_difficulty: 'easy' });
  const sol = sql(`select solution from puzzle_solutions where puzzle_id = '${game.puzzle_id}'`);
  const w = JSON.parse(sql(`select json_build_object('cells', cells) from puzzle_words where puzzle_id = '${game.puzzle_id}' and dir = 'across' order by number limit 1`));
  const idx = w.cells[0];
  const wrongLetter = sol[idx] === 'Q' ? 'Z' : 'Q';

  const b = await chromium.launch();
  const open = async (u) => {
    const p = await (await b.newContext({ viewport: { width: 1280, height: 860 }, deviceScaleFactor: 1 })).newPage();
    p.on('pageerror', (e) => errs.push(e.message));
    p.on('dialog', (d) => d.accept());
    await p.goto(BASE + '/', { waitUntil: 'load' });
    await p.getByTestId('email').fill(u.email); await p.getByTestId('password').fill('correct-horse-battery'); await p.getByTestId('submit').click();
    await p.getByTestId('choice-easy').waitFor({ timeout: 30000 });
    await p.goto(`${BASE}/game/${game.id}`, { waitUntil: 'load' });
    await p.getByTestId('grid').filter({ visible: true }).first().waitFor({ timeout: 20000 });
    await p.waitForTimeout(1500);
    return p;
  };
  const p = await open(me), q = await open(friend);
  await p.getByTestId(`cell-${idx}`).click();
  await p.keyboard.type(wrongLetter);
  await p.getByTestId(`cell-${idx}`).click();
  await p.getByTestId('help').click();
  await p.getByTestId('help-check-word').click();
  await p.getByTestId(`wrong-${idx}`).waitFor({ timeout: 10000 });
  console.log(`sam checked: square ${idx} crossed out for sam`);
  await q.getByTestId(`wrong-${idx}`).waitFor({ timeout: 10000 });
  console.log('rae sees it crossed out too (live)');
  await q.screenshot({ path: `${OUT}/shared-mark-friend.png` });
  await q.reload({ waitUntil: 'load' });
  await q.getByTestId(`wrong-${idx}`).waitFor({ timeout: 20000 });
  console.log('still crossed out for rae after reloading');
  await q.getByTestId(`cell-${idx}`).click();
  await q.keyboard.type(sol[idx]);
  await q.getByTestId(`wrong-${idx}`).waitFor({ state: 'detached', timeout: 10000 });
  await p.getByTestId(`wrong-${idx}`).waitFor({ state: 'detached', timeout: 10000 });
  console.log('rae fixed it: mark gone for both');
  const left = sql(`select count(*) from cell_marks where game_id = '${game.id}'`);
  if (left !== '0') throw new Error(`marks left: ${left}`);
  console.log(errs.length ? 'ERRORS:\n' + errs.join('\n') : 'No page errors');
  await b.close();
})().catch((e) => { console.error('FAILED', e.message.split('\n')[0]); console.log(errs.join('\n')); process.exit(1); });
