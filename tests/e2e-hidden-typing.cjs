// Typing in one puzzle never adds letters to another puzzle opened earlier
// (which stays mounted, hidden, behind it).
//   node tests/e2e-hidden-typing.cjs
const { chromium } = require('playwright');
const { execSync } = require('child_process');
const { createClient } = require('@supabase/supabase-js');
const BASE = process.env.BASE || 'http://localhost:8081';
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
  const a = await mk('kit'), friend = await mk('lou');
  const { data: prof } = await a.c.from('profiles').select('friend_code').eq('id', a.id).single();
  await friend.c.rpc('add_friend_by_code', { code: prof.friend_code });
  const { data: g1 } = await a.c.rpc('create_group', { group_name: 'First', member_ids: [friend.id] });
  const { data: g2 } = await a.c.rpc('create_group', { group_name: 'Second', member_ids: [friend.id] });
  const { data: game1 } = await a.c.rpc('start_game', { g: g1.id, want_size: 15, want_difficulty: 'easy' });
  const { data: game2 } = await a.c.rpc('start_game', { g: g2.id, want_size: 15, want_difficulty: 'easy' });
  const count = (id) => Number(sql(`select count(*) from game_cells where game_id = '${id}'`));

  const b = await chromium.launch();
  const p = await (await b.newContext({ viewport: { width: 1280, height: 860 } })).newPage();
  p.on('pageerror', (e) => errs.push(e.message));
  await p.goto(BASE + '/', { waitUntil: 'load' });
  await p.getByTestId('email').fill(a.email); await p.getByTestId('password').fill('correct-horse-battery'); await p.getByTestId('submit').click();
  await p.getByTestId('choice-easy').waitFor({ timeout: 30000 });
  // Open the first group's puzzle and type a word, then the second group's and type there.
  await p.getByTestId(`sidebar-group-${g1.id}`).click();
  await p.getByTestId('grid').filter({ visible: true }).first().waitFor({ timeout: 20000 });
  await p.waitForTimeout(1000);
  await p.keyboard.type('ABC');
  await p.waitForTimeout(1500);
  const first = count(game1.id);
  await p.getByTestId(`sidebar-group-${g2.id}`).click();
  await p.waitForURL(new RegExp(game2.id));
  await p.waitForTimeout(1500);
  await p.keyboard.type('XYZW');
  await p.waitForTimeout(2000);
  const firstAfter = count(game1.id), second = count(game2.id);
  console.log(`first puzzle: ${first} letters, then ${firstAfter} after typing in the second; second puzzle: ${second}`);
  const ok = first === 3 && firstAfter === 3 && second === 4;
  console.log(ok ? 'OK' : 'LETTERS LEAKED');
  console.log(errs.length ? 'ERRORS:\n' + errs.join('\n') : 'No page errors');
  await b.close();
  if (!ok) process.exit(1);
})().catch((e) => { console.error('FAILED', e.message.split('\n')[0]); console.log(errs.join('\n')); process.exit(1); });
