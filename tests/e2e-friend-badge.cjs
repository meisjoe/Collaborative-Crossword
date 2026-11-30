// A friend request shows as a count on Friends (phone menu and desktop top
// bar), arriving live; answering it clears the count.
//   node tests/e2e-friend-badge.cjs <screenshot folder>
const { chromium } = require('playwright');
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
    return { c, id: data.user.id, email, name: n };
  };
  // Host is friends with both; Jo and Kai only share Host's group.
  const host = await mk('Host'), jo = await mk('Jo'), kai = await mk('Kai'), lee = await mk('Lee');
  const { data: hp } = await host.c.from('profiles').select('friend_code').eq('id', host.id).single();
  for (const u of [jo, kai, lee]) await u.c.rpc('add_friend_by_code', { code: hp.friend_code });
  await host.c.rpc('create_group', { group_name: 'Mixer', member_ids: [jo.id, kai.id, lee.id] });

  const b = await chromium.launch();
  for (const [label, viewport, who, sender] of [['phone', { width: 390, height: 844 }, jo, kai], ['desktop', { width: 1280, height: 860 }, kai, lee]]) {
    const p = await (await b.newContext({ viewport, deviceScaleFactor: 2 })).newPage();
    p.on('pageerror', (e) => errs.push(e.message));
    await p.goto(BASE + '/', { waitUntil: 'load' });
    await p.getByTestId('email').fill(who.email); await p.getByTestId('password').fill('correct-horse-battery'); await p.getByTestId('submit').click();
    await p.getByTestId('choice-easy').waitFor({ timeout: 30000 });
    await p.waitForTimeout(2000);
    const badge = label === 'phone' ? p.getByTestId('nav-badge-friends') : p.getByTestId('friends-badge');
    step(`${label}: no badge to start: ${(await badge.count()) === 0}`);
    const { error } = await sender.c.rpc('send_friend_request', { to_user: who.id });
    if (error) throw error;
    await badge.waitFor({ timeout: 15000 });
    step(`${label}: ${sender.name}'s request arrives live: Friends shows ${await badge.innerText()}`);
    await p.screenshot({ path: `${OUT}/friend-badge-${label}.png` });
    await (label === 'phone' ? p.getByTestId('nav-friends') : p.getByTestId('nav-friends')).click();
    await p.getByTestId(`accept-${sender.name}`).filter({ visible: true }).first().click();
    await badge.waitFor({ state: 'detached', timeout: 15000 });
    step(`${label}: accepted, badge gone`);
  }
  console.log(errs.length ? 'ERRORS:\n' + errs.join('\n') : 'No page errors');
  await b.close();
})().catch((e) => { console.error('FAILED', e.message.split('\n')[0]); console.log(errs.join('\n')); process.exit(1); });
