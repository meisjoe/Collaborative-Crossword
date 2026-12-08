// Pencil mode: a guess shows lighter for everyone in the group (live and after
// a reload); inking over it makes it a normal letter. On a phone, the key left
// of Z switches between Across and Down.
//   node tests/e2e-pencil.cjs <screenshot folder>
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
  const { data: grp } = await me.c.rpc('create_group', { group_name: 'Pencils', member_ids: [friend.id] });
  const { data: game } = await me.c.rpc('start_game', { g: grp.id, want_size: 15, want_difficulty: 'easy' });
  const sol = sql(`select solution from puzzle_solutions where puzzle_id = '${game.puzzle_id}'`);
  const w = JSON.parse(sql(`select json_build_object('cells', cells) from puzzle_words where puzzle_id = '${game.puzzle_id}' and dir = 'across' order by number limit 1`));
  const idx = w.cells[0];
  const wrongLetter = sol[idx] === 'Q' ? 'Z' : 'Q';

  const b = await chromium.launch();
  const open = async (u, phone) => {
    const p = await (await b.newContext(phone ? { ...require('playwright').devices['iPhone 13'] } : { viewport: { width: 1280, height: 860 }, deviceScaleFactor: 1 })).newPage();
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
  const label = (pg) => pg.getByTestId(`cell-${idx}`).filter({ visible: true }).first().getAttribute('aria-label');
  await p.getByTestId(`cell-${idx}`).click();
  await p.getByTestId('pencil-toggle').click();
  await p.keyboard.type(sol[idx]);
  if (!(await label(p)).includes('pencil')) throw new Error('no pencil on own screen: ' + await label(p));
  console.log('sam typed a guess: shown as pencil');
  await q.waitForFunction((i) => (document.querySelector(`[data-testid="cell-${i}"]`)?.getAttribute('aria-label') || '').includes('pencil'), idx, { timeout: 10000 });
  console.log('rae sees the guess as pencil (live)');
  await p.screenshot({ path: `${OUT}/pencil-own.png` });
  await q.reload({ waitUntil: 'load' });
  await q.waitForFunction((i) => (document.querySelector(`[data-testid="cell-${i}"]`)?.getAttribute('aria-label') || '').includes('pencil'), idx, { timeout: 20000 });
  console.log('still pencil after reload');
  await q.getByTestId(`cell-${idx}`).click();
  await q.keyboard.type(sol[idx]);
  await p.waitForFunction((i) => !(document.querySelector(`[data-testid="cell-${i}"]`)?.getAttribute('aria-label') || '').includes('pencil'), idx, { timeout: 10000 });
  console.log('rae inked over it: normal letter for both');
  if (sql(`select count(*) from pencil_marks where game_id = '${game.id}'`) !== '0') throw new Error('marks left');
  // Phone: direction key.
  const ph = await open(me, true);
  await ph.getByTestId(`cell-${idx}`).filter({ visible: true }).first().click();
  const d0 = await ph.getByTestId('key-direction').getAttribute('aria-label');
  await ph.getByTestId('key-direction').click();
  await ph.waitForTimeout(300);
  const d1 = await ph.getByTestId('key-direction').getAttribute('aria-label');
  if (d0 === d1) throw new Error('direction key did nothing: ' + d0);
  console.log(`direction key: "${d0}" -> "${d1}"`);
  await ph.getByTestId('pencil-toggle').click();
  await ph.screenshot({ path: `${OUT}/pencil-phone.png` });
  console.log(errs.length ? 'ERRORS:\n' + errs.join('\n') : 'No page errors');
  await b.close();
})().catch((e) => { console.error('FAILED', e.message.split('\n')[0]); console.log(errs.join('\n')); process.exit(1); });
