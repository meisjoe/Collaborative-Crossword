// @mentions and reactions: Ana types "@B", picks Ben from the suggestions and
// sends; Ben sees the message highlighted and reacts; Ana sees the reaction
// live and adds her own.
//   node tests/e2e-reactions.cjs <screenshot folder>
const { chromium, devices } = require('playwright');
const { execSync } = require('child_process');
const { createClient } = require('@supabase/supabase-js');
const BASE = process.env.BASE || 'http://localhost:8081', OUT = process.argv[2] || '.';
const run = Date.now().toString(36);
const status = JSON.parse(execSync('npx supabase status -o json', { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }));
const service = createClient(status.API_URL, status.SERVICE_ROLE_KEY, { auth: { persistSession: false } });
const errs = [];
const vis = (loc) => loc.filter({ visible: true }).first();
const PASSWORD = 'correct-horse-battery';

(async () => {
  const { enableTwoFactor, totp } = await import('./totp.mjs');
  const mk = async (name, role) => {
    const c = createClient(status.API_URL, status.ANON_KEY, { auth: { persistSession: false } });
    const email = `${name.toLowerCase()}-react-${run}@example.com`;
    const { data, error } = await c.auth.signUp({ email, password: PASSWORD, options: { data: { display_name: `${name} ${run}` } } });
    if (error) throw error;
    let secret = null;
    if (role) {
      await service.from('admins').insert({ user_id: data.user.id, role });
      secret = (await enableTwoFactor(c)).secret;
    }
    return { c, id: data.user.id, email, secret, name: `${name} ${run}` };
  };
  const ana = await mk('Ana'), ben = await mk('Ben');
  const { data: prof } = await ana.c.from('profiles').select('friend_code').eq('id', ana.id).single();
  await ben.c.rpc('add_friend_by_code', { code: prof.friend_code });
  const { data: grp } = await ana.c.rpc('create_group', { group_name: 'Reacting', member_ids: [ben.id] });

  const b = await chromium.launch();
  const { defaultBrowserType, ...iphone } = devices['iPhone 13'];
  const open = async (who) => {
    const p = await (await b.newContext(iphone)).newPage();
    p.on('pageerror', (e) => errs.push(`${who.name}: ${e.message}`));
    await p.goto(BASE + '/', { waitUntil: 'load' });
    await p.getByTestId('email').fill(who.email); await p.getByTestId('password').fill(PASSWORD); await p.getByTestId('submit').click();
    await p.getByTestId('choice-easy').waitFor({ timeout: 30000 });
    await p.goto(`${BASE}/group/${grp.id}`, { waitUntil: 'load' });
    await vis(p.getByText(/^Chat( \(\d+\))?$/)).click();
    await vis(p.getByTestId('chat-input')).waitFor();
    return p;
  };
  const p = await open(ana), q = await open(ben);
  await p.waitForTimeout(1500);
  await vis(p.getByTestId('chat-input')).fill('great work @B');
  await vis(p.getByTestId(`mention-${ben.id}`)).click();
  const typed = await vis(p.getByTestId('chat-input')).inputValue();
  if (typed !== `great work @${ben.name} `) throw new Error('after picking: ' + typed);
  console.log(`✓ suggestion filled in "${typed.trim()}"`);
  await p.keyboard.type('want to do a hard one?');
  await vis(p.getByTestId('chat-send')).click();

  const sent = await vis(p.getByTestId('chat-input')).inputValue();
  const bubble = vis(q.getByTestId(/^mentions-me-/));
  await bubble.waitFor({ timeout: 10000 });
  const id = (await bubble.getAttribute('data-testid')).split('-').pop();
  const body = await bubble.innerText();
  if (body !== `great work @${ben.name} want to do a hard one?`) throw new Error('message reads: ' + body + ' / box: ' + sent);
  console.log(`✓ Ben sees "${body}" highlighted as mentioning him`);
  const { data: note } = await service.from('notifications_outbox').select('kind, title').eq('user_id', ben.id).eq('kind', 'mention');
  if (!note.length) throw new Error('no mention notification queued');
  console.log(`✓ push queued for Ben: "${note[0].title}"`);
  await q.screenshot({ path: `${OUT}/mention.png` });

  await vis(q.getByTestId(`message-${id}`)).click();
  await q.getByTestId('message-menu').waitFor();
  await q.getByTestId('react-👍').click();
  await vis(p.getByTestId(`reaction-${id}-👍`)).waitFor({ timeout: 10000 });
  console.log('✓ Ben reacted 👍; Ana sees it live');
  await vis(p.getByTestId(`reaction-${id}-👍`)).click();
  await p.waitForFunction((i) => [...document.querySelectorAll(`[data-testid="reaction-${i}-👍"]`)].some((e) => /2/.test(e.textContent)), id, { timeout: 10000 });
  await q.waitForFunction((i) => [...document.querySelectorAll(`[data-testid="reaction-${i}-👍"]`)].some((e) => /2/.test(e.textContent)), id, { timeout: 10000 });
  console.log('✓ Ana tapped the chip: 👍 2 for both');
  await q.screenshot({ path: `${OUT}/reactions.png` });
  await vis(p.getByTestId(`reaction-${id}-👍`)).click();
  await q.waitForFunction((i) => [...document.querySelectorAll(`[data-testid="reaction-${i}-👍"]`)].some((e) => /1/.test(e.textContent)), id, { timeout: 10000 });
  console.log('✓ Ana took hers back: 👍 1');
  console.log(errs.length ? 'ERRORS:\n' + errs.join('\n') : 'No page errors');
  await b.close();
})().catch((e) => { console.error('FAILED', e.message.split('\n')[0], (e.stack.match(/e2e-reactions.cjs:(\d+)/) || [])[1]); console.log(errs.join('\n')); process.exit(1); });
