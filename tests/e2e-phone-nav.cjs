// Phones: the bottom menu is on every page but puzzles (group pages too) and
// reaches every main page; it isn't pushed off the bottom of the screen. A
// puzzle has a menu button and a group button in its header instead.
//   node tests/e2e-phone-nav.cjs <screenshot folder>
const { chromium, devices } = require('playwright');
const { execSync } = require('child_process');
const { createClient } = require('@supabase/supabase-js');
const BASE = process.env.BASE || 'http://localhost:8081', OUT = process.argv[2] || '.';
const run = Date.now().toString(36);
const status = JSON.parse(execSync('npx supabase status -o json', { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }));
const errs = [];
const step = (s) => console.log('✓', s);

(async () => {
  const mk = async (n) => {
    const c = createClient(status.API_URL, status.ANON_KEY, { auth: { persistSession: false } });
    const email = `${n}-${run}@example.com`;
    const { data } = await c.auth.signUp({ email, password: 'correct-horse-battery', options: { data: { display_name: n } } });
    return { c, id: data.user.id, email };
  };
  const me = await mk('navi'), friend = await mk('pal');
  const { data: prof } = await me.c.from('profiles').select('friend_code').eq('id', me.id).single();
  await friend.c.rpc('add_friend_by_code', { code: prof.friend_code });
  const { data: grp } = await me.c.rpc('create_group', { group_name: 'Navigators', member_ids: [friend.id] });
  const { data: game } = await me.c.rpc('start_game', { g: grp.id, want_size: 15, want_difficulty: 'easy' });

  const b = await chromium.launch();
  const { defaultBrowserType, ...iphone } = devices['iPhone 13'];
  const p = await (await b.newContext(iphone)).newPage();
  p.on('pageerror', (e) => errs.push(e.message));
  await p.goto(BASE + '/', { waitUntil: 'load' });
  await p.getByTestId('email').fill(me.email); await p.getByTestId('password').fill('correct-horse-battery'); await p.getByTestId('submit').click();
  await p.getByTestId('choice-easy').waitFor({ timeout: 30000 });
  const vh = p.viewportSize().height;
  const navOk = async (where) => {
    const nav = p.getByTestId('phone-nav');
    await nav.waitFor({ timeout: 10000 });
    const box = await nav.boundingBox();
    const bottom = Math.round(box.y + box.height);
    if (bottom > vh + 1) throw new Error(`${where}: menu runs off the screen (bottom ${bottom} > ${vh})`);
    return `menu at ${Math.round(box.y)}–${bottom} of ${vh}`;
  };
  step(`Play: ${await navOk('Play')}`);

  // In a puzzle there's no bottom menu (room for the grid): a menu button top
  // left has the main pages, and a group button top right has the group's
  // page and settings and your other groups.
  const { data: grp2 } = await me.c.rpc('create_group', { group_name: 'Second Crew', member_ids: [friend.id] });
  await p.goto(`${BASE}/game/${game.id}`, { waitUntil: 'load' });
  await p.getByTestId('grid').filter({ visible: true }).first().waitFor({ timeout: 20000 });
  await p.waitForTimeout(800);
  if (await p.getByTestId('phone-nav').count()) throw new Error('puzzle still shows the bottom menu');
  const mb = await p.getByTestId('game-menu').boundingBox(), gb = await p.getByTestId('game-groups').boundingBox();
  step(`in a puzzle: no bottom menu; menu button at (${Math.round(mb.x)},${Math.round(mb.y)}), group button at (${Math.round(gb.x)},${Math.round(gb.y)})`);
  await p.screenshot({ path: `${OUT}/phone-nav-puzzle.png` });
  await p.getByTestId('game-menu').click();
  await p.getByTestId('game-menu-panel').waitFor({ timeout: 10000 });
  await p.screenshot({ path: `${OUT}/phone-nav-menu.png` });
  await p.getByTestId('game-menu-leaders').click();
  await p.waitForURL(/\/leaders/, { timeout: 15000 });
  step(`menu → Leaders (${await navOk('leaders')})`);
  await p.goto(`${BASE}/game/${game.id}`, { waitUntil: 'load' });
  await p.getByTestId('game-groups').click();
  await p.getByTestId(`game-groups-${grp2.id}`).waitFor({ timeout: 10000 });
  if (await p.getByTestId(`game-groups-${grp.id}`).count()) throw new Error('current group listed under Switch group');
  await p.screenshot({ path: `${OUT}/phone-nav-groups.png` });
  await p.getByTestId(`game-groups-${grp2.id}`).click();
  await p.waitForURL(new RegExp(`/group/${grp2.id}`), { timeout: 15000 });
  step('group button → switch to Second Crew');
  await p.goto(`${BASE}/game/${game.id}`, { waitUntil: 'load' });
  await p.getByTestId('game-groups').click();
  await p.getByTestId('game-groups-page').click();
  await p.waitForURL(new RegExp(`/group/${grp.id}$`), { timeout: 15000 });
  step(`group button → Group page (${await navOk('group page')})`);
  for (const [id, url, check] of [
    ['nav-leaders', /\/leaders/, 'my-row'],
    ['nav-groups', /\/groups/, null],
    ['nav-friends', /\/friends/, null],
    ['nav-me', /\/me/, 'sign-out'],
    ['nav-play', /\/$/, 'choice-easy'],
  ]) {
    await p.getByTestId(id).click();
    await p.waitForURL(url, { timeout: 15000 });
    if (check) await p.getByTestId(check).filter({ visible: true }).first().waitFor({ timeout: 20000 });
    step(`${id.slice(4)} → ${p.url().replace(BASE, '')} (${await navOk(id)})`);
    if (id === 'nav-leaders') await p.screenshot({ path: `${OUT}/phone-nav-leaders.png` });
  }
  // From a group page too.
  await p.goto(`${BASE}/group/${grp.id}`, { waitUntil: 'load' });
  await p.waitForTimeout(1500);
  await p.getByTestId('nav-leaders').click();
  await p.waitForURL(/\/leaders/, { timeout: 15000 });
  step('group page → Leaders');
  console.log(errs.length ? 'ERRORS:\n' + errs.join('\n') : 'No page errors');
  await b.close();
})().catch((e) => { console.error('FAILED', e.message.split('\n')[0]); console.log(errs.join('\n')); process.exit(1); });
