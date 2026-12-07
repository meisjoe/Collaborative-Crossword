// Opening a finished group puzzle after the group has started a new one goes
// straight to the new one, except from the group's list of past puzzles
// or the Play tab's Solved list (?review=1), which show the old one.
//   node tests/e2e-skip-finished.cjs
const { chromium, devices } = require('playwright');
const { execSync } = require('child_process');
const { createClient } = require('@supabase/supabase-js');
const BASE = process.env.BASE || 'http://localhost:8081';
const run = Date.now().toString(36);
const status = JSON.parse(execSync('npx supabase status -o json', { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }));
const admin = createClient(status.API_URL, status.SERVICE_ROLE_KEY, { auth: { persistSession: false } });
const errs = [];
const step = (s) => console.log('✓', s);

(async () => {
  const mk = async (n) => {
    const c = createClient(status.API_URL, status.ANON_KEY, { auth: { persistSession: false } });
    const email = `${n}-${run}@example.com`;
    const { data } = await c.auth.signUp({ email, password: 'correct-horse-battery', options: { data: { display_name: n } } });
    return { c, id: data.user.id, email };
  };
  const me = await mk('skipper'), pal = await mk('mate');
  const { data: prof } = await me.c.from('profiles').select('friend_code').eq('id', me.id).single();
  await pal.c.rpc('add_friend_by_code', { code: prof.friend_code });
  const { data: grp } = await me.c.rpc('create_group', { group_name: 'Skippers', member_ids: [pal.id] });
  const { data: oldGame } = await me.c.rpc('start_game', { g: grp.id, want_size: 15, want_difficulty: 'easy' });
  const { error: e1 } = await admin.from('games').update({ completed_at: new Date().toISOString() }).eq('id', oldGame.id);
  if (e1) throw e1;
  const { data: newGame, error: e2 } = await pal.c.rpc('start_game', { g: grp.id, want_size: 15, want_difficulty: 'easy' });
  if (e2) throw e2;

  const b = await chromium.launch();
  const { defaultBrowserType, ...iphone } = devices['iPhone 13'];
  const p = await (await b.newContext(iphone)).newPage();
  p.on('pageerror', (e) => errs.push(e.message));
  await p.goto(BASE + '/', { waitUntil: 'load' });
  await p.getByTestId('email').fill(me.email); await p.getByTestId('password').fill('correct-horse-battery'); await p.getByTestId('submit').click();
  await p.getByTestId('choice-easy').waitFor({ timeout: 30000 });

  await p.goto(`${BASE}/game/${oldGame.id}`, { waitUntil: 'load' });
  await p.waitForURL(new RegExp(`/game/${newGame.id}`), { timeout: 20000 });
  await p.getByTestId('grid').filter({ visible: true }).first().waitFor({ timeout: 20000 });
  step('old finished puzzle → straight to the new one');

  await p.goto(`${BASE}/group/${grp.id}`, { waitUntil: 'load' });
  await p.getByTestId(`group-game-${oldGame.id}`).click();
  await p.getByTestId(`open-game-${oldGame.id}`).click();
  await p.waitForURL(/review=1/, { timeout: 15000 });
  await p.waitForTimeout(2500);
  if (!p.url().includes(oldGame.id)) throw new Error('past-puzzles list did not show the old puzzle: ' + p.url());
  step('from the group\'s past puzzles → shows the old one');

  // From the Play tab's Solved list too: the old puzzle, with its scores card.
  await p.goto(`${BASE}/`, { waitUntil: 'load' });
  await p.getByTestId(`play-game-${oldGame.id}`).click();
  await p.waitForURL(/review=1/, { timeout: 15000 });
  await p.getByTestId('completion').waitFor({ timeout: 20000 });
  await p.waitForTimeout(1500);
  if (!p.url().includes(oldGame.id)) throw new Error('Play tab solved puzzle went elsewhere: ' + p.url());
  step('from the Play tab\'s Solved list → the old puzzle, Solved card showing');

  // A finished puzzle with nothing newer stays put.
  await admin.from('games').update({ completed_at: new Date().toISOString() }).eq('id', newGame.id);
  await p.goto(`${BASE}/game/${newGame.id}`, { waitUntil: 'load' });
  await p.waitForTimeout(3000);
  if (!p.url().includes(newGame.id)) throw new Error('latest finished puzzle moved: ' + p.url());
  step('latest finished puzzle (nothing newer) stays put');
  console.log(errs.length ? 'ERRORS:\n' + errs.join('\n') : 'No page errors');
  await b.close();
})().catch((e) => { console.error('FAILED', e.message.split('\n')[0]); console.log(errs.join('\n')); process.exit(1); });
