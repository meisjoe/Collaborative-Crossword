// A player reports a chat message; a moderator removes it from Staff tools and
// it disappears from the group's chat live.
//   node tests/e2e-chat-reports.cjs <screenshot folder>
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
    const email = `${name.toLowerCase()}-chatrep-${run}@example.com`;
    const { data, error } = await c.auth.signUp({ email, password: PASSWORD, options: { data: { display_name: `${name} ${run}` } } });
    if (error) throw error;
    let secret = null;
    if (role) {
      await service.from('admins').insert({ user_id: data.user.id, role });
      secret = (await enableTwoFactor(c)).secret;
    }
    return { c, id: data.user.id, email, secret, name: `${name} ${run}` };
  };
  const ana = await mk('Ana'), ben = await mk('Ben'), mo = await mk('Moe', 'moderator');
  const { data: prof } = await ana.c.from('profiles').select('friend_code').eq('id', ana.id).single();
  await ben.c.rpc('add_friend_by_code', { code: prof.friend_code });
  const { data: grp } = await ana.c.rpc('create_group', { group_name: 'Chat test', member_ids: [ben.id] });
  const { data: msg } = await ben.c.from('messages').insert({ group_id: grp.id, user_id: ben.id, body: 'ana is a slowpoke' }).select().single();

  const b = await chromium.launch();
  const { defaultBrowserType, ...iphone } = devices['iPhone 13'];
  const open = async (who) => {
    const p = await (await b.newContext(iphone)).newPage();
    p.on('pageerror', (e) => errs.push(`${who.name}: ${e.message}`));
    await p.goto(BASE + '/', { waitUntil: 'load' });
    await p.getByTestId('email').fill(who.email); await p.getByTestId('password').fill(PASSWORD); await p.getByTestId('submit').click();
    if (who.secret) {
      await vis(p.getByTestId('app-code-input')).fill(totp(who.secret));
      await vis(p.getByTestId('two-factor-submit')).click();
    }
    await p.getByTestId('choice-easy').waitFor({ timeout: 30000 });
    return p;
  };

  const p = await open(ana);
  await p.goto(`${BASE}/group/${grp.id}`, { waitUntil: 'load' });
  await vis(p.getByText(/^Chat( \(\d+\))?$/)).click();
  await vis(p.getByTestId(`message-${msg.id}`)).click();
  await p.getByTestId('message-menu').waitFor();
  await p.getByTestId('message-report').click();
  await p.getByTestId('message-reason-mean').click();
  await p.getByTestId('message-report-note').fill('Name calling');
  await p.screenshot({ path: `${OUT}/chat-report.png` });
  await p.getByTestId('message-report-send').click();
  await p.getByTestId('message-report-thanks').waitFor();
  await p.getByTestId('message-report-done').click();
  await vis(p.getByText('You reported this')).waitFor();
  console.log('✓ Ana reported Ben\'s message; it says "You reported this"');

  const m = await open(mo);
  await m.goto(`${BASE}/admin`, { waitUntil: 'load' });
  const count = await vis(m.getByTestId('open-chat-reports')).innerText();
  console.log(`✓ Staff tools: "${count}"`);
  await vis(m.getByTestId('admin-chat-reports')).click();
  await vis(m.getByTestId(`chat-report-${msg.id}`)).waitFor({ timeout: 15000 });
  await m.screenshot({ path: `${OUT}/chat-report-queue.png` });
  await vis(m.getByTestId(`chat-report-remove-${msg.id}`)).click();
  await vis(m.getByTestId(`chat-report-${msg.id}`)).waitFor({ state: 'detached', timeout: 10000 });
  console.log('✓ moderator removed it; queue cleared');
  await p.getByTestId(`message-${msg.id}`).first().waitFor({ state: 'detached', timeout: 10000 });
  console.log('✓ gone from Ana\'s open chat (live)');
  console.log(errs.length ? 'ERRORS:\n' + errs.join('\n') : 'No page errors');
  await b.close();
})().catch((e) => { console.error('FAILED', e.message.split('\n')[0], (e.stack.match(/e2e-chat-reports.cjs:(\d+)/) || [])[1]); console.log(errs.join('\n')); process.exit(1); });
