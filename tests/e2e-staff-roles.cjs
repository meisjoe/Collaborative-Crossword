// Browser test: staff roles below admin, on a phone.
//  - a clue editor sees Staff tools → Clues only, and the flag on the clue bar;
//  - a moderator also sees accounts, gives credits, but can't touch other staff;
//  - an admin makes someone a clue editor from their account page.
//   node tests/e2e-staff-roles.cjs <screenshot folder>
const { chromium, devices } = require('playwright');
const { execSync } = require('child_process');
const { createClient } = require('@supabase/supabase-js');
const BASE = process.env.BASE || 'http://localhost:8081', OUT = process.argv[2] || '.';
const run = Date.now().toString(36);
const status = JSON.parse(execSync('npx supabase status -o json', { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }));
const service = createClient(status.API_URL, status.SERVICE_ROLE_KEY, { auth: { persistSession: false } });
const errs = [];
const step = (s) => console.log('✓', s);
const vis = (loc) => loc.filter({ visible: true }).first();
const PASSWORD = 'correct-horse-battery';

(async () => {
  const { enableTwoFactor, totp } = await import('./totp.mjs');
  const mk = async (name, role) => {
    const c = createClient(status.API_URL, status.ANON_KEY, { auth: { persistSession: false } });
    const email = `${name.toLowerCase()}-staff-${run}@example.com`;
    const { data, error } = await c.auth.signUp({ email, password: PASSWORD, options: { data: { display_name: `${name} ${run}` } } });
    if (error) throw error;
    let secret = null;
    if (role) {
      await service.from('admins').insert({ user_id: data.user.id, role });
      secret = (await enableTwoFactor(c)).secret;
    }
    return { c, id: data.user.id, email, secret, name: `${name} ${run}` };
  };
  const ed = await mk('Edie', 'clue_editor'), mo = await mk('Moe', 'moderator'), boss = await mk('Bea', 'admin'), pat = await mk('Pat', null);
  const { data: game } = await pat.c.rpc('start_game', { g: null, want_size: 15, want_difficulty: 'easy' });

  const b = await chromium.launch();
  const { defaultBrowserType, ...iphone } = devices['iPhone 13'];
  const open = async (who) => {
    const p = await (await b.newContext(iphone)).newPage();
    p.on('pageerror', (e) => errs.push(`${who.name}: ${e.message}`));
    p.on('dialog', (d) => d.accept());
    await p.goto(BASE + '/', { waitUntil: 'load' });
    await p.getByTestId('email').fill(who.email); await p.getByTestId('password').fill(PASSWORD); await p.getByTestId('submit').click();
    if (who.secret) {
      await vis(p.getByTestId('app-code-input')).fill(totp(who.secret));
      await vis(p.getByTestId('two-factor-submit')).click();
    }
    await p.getByTestId('choice-easy').waitFor({ timeout: 30000 });
    return p;
  };
  const staffHome = async (p) => {
    await p.goto(BASE + '/me', { waitUntil: 'load' });
    const btn = vis(p.getByTestId('open-admin'));
    await btn.waitFor({ timeout: 15000 });
    const label = (await btn.innerText()).trim();
    await btn.click();
    await vis(p.getByTestId('admin-clues')).waitFor({ timeout: 15000 });
    return label;
  };

  // Clue editor: Staff tools → Clues only; can open the clue page and flag from the clue bar.
  const pe = await open(ed);
  step(`clue editor: Me → "${await staffHome(pe)}"`);
  if (await pe.getByTestId('admin-search').count()) throw new Error('clue editor should not see accounts');
  if (await pe.getByTestId('admin-inbox').count()) throw new Error('clue editor should not see the support inbox');
  await pe.screenshot({ path: `${OUT}/staff-clue-editor.png` });
  await vis(pe.getByTestId('admin-clues')).click();
  await pe.waitForURL(/\/admin\/clues/);
  await pe.waitForTimeout(1500);
  if (await pe.getByText("This page isn't open to your account.").count()) throw new Error('clue editor refused the clue page');
  step('clue editor: opens Clues to review');
  await pe.goto(BASE + '/admin/words', { waitUntil: 'load' });
  await vis(pe.getByText("This page isn't open to your account.")).waitFor({ timeout: 15000 });
  step('clue editor: Excluded words is refused');
  const { data: g2 } = await ed.c.rpc('start_game', { g: null, want_size: 15, want_difficulty: 'easy' });
  await pe.goto(`${BASE}/game/${g2.id}`, { waitUntil: 'load' });
  await vis(pe.getByTestId('flag-clue')).waitFor({ timeout: 20000 });
  step('clue editor: flag button on the clue bar');

  // Moderator: clues and accounts; gives Pat credits; can't touch the admin.
  const pm = await open(mo);
  step(`moderator: Me → "${await staffHome(pm)}"`);
  await vis(pm.getByTestId('admin-search')).fill(pat.email);
  await vis(pm.getByTestId(`admin-user-${pat.email}`)).click();
  await vis(pm.getByTestId('credits')).fill('2');
  await vis(pm.getByTestId('give-credits')).click();
  await vis(pm.getByTestId('admin-done')).waitFor({ timeout: 15000 });
  step(`moderator: ${await vis(pm.getByTestId('admin-done')).innerText()}`);
  if (await pm.getByTestId('save-staff-role').count()) throw new Error('moderator should not pick staff roles');
  if (await pm.getByTestId('reset-two-factor').count()) throw new Error('moderator should not reset two-factor');
  await pm.screenshot({ path: `${OUT}/staff-moderator-account.png`, fullPage: true });
  await pm.goto(`${BASE}/admin/user/${boss.id}`, { waitUntil: 'load' });
  await vis(pm.getByTestId('cannot-act')).waitFor({ timeout: 15000 });
  if (await pm.getByTestId('ban').count() || await pm.getByTestId('give-credits').count()) throw new Error('moderator sees actions on an admin');
  step(`moderator on the admin's page: "${await vis(pm.getByTestId('cannot-act')).innerText()}"`);

  // Admin: makes Pat a clue editor from Pat's page.
  const pb = await open(boss);
  await pb.goto(`${BASE}/admin/user/${pat.id}`, { waitUntil: 'load' });
  await vis(pb.getByText('Clue editor', { exact: true })).click();
  await vis(pb.getByTestId('save-staff-role')).click();
  await vis(pb.getByTestId('admin-done')).waitFor({ timeout: 15000 });
  await vis(pb.getByTestId('admin-user-role')).waitFor();
  const { data: role } = await pat.c.rpc('am_i_staff');
  if (role !== 'clue_editor') throw new Error(`Pat's role is ${role}`);
  step(`admin: ${await vis(pb.getByTestId('admin-done')).innerText()} (Pat is now ${role})`);
  await pb.getByTestId('save-staff-role').scrollIntoViewIfNeeded();
  await pb.screenshot({ path: `${OUT}/staff-admin-role.png` });

  console.log(errs.length ? 'ERRORS:\n' + errs.join('\n') : 'No page errors');
  await b.close();
})().catch((e) => { console.error('FAILED', e.message.split('\n')[0]); console.log(errs.join('\n')); process.exit(1); });
