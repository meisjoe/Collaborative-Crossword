// A player suggests a feature; a moderator approves it; another player backs
// it and sees the staff note once it's planned.
//   node tests/e2e-features.cjs <screenshot folder>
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
const shot = (p, name) => p.screenshot({ path: `${OUT}/${name}.png`, fullPage: true });

(async () => {
  const { enableTwoFactor, totp } = await import('./totp.mjs');
  const mk = async (name, role) => {
    const c = createClient(status.API_URL, status.ANON_KEY, { auth: { persistSession: false } });
    const email = `${name.toLowerCase()}-feat-${run}@example.com`;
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

  // A couple of approved ideas already on the list, one with a donation.
  const seed = async (who, title, details, st, cents) => {
    const { data: id } = await who.c.rpc('submit_feature_request', { the_title: title, the_details: details });
    await service.from('feature_requests').update({ status: st }).eq('id', id);
    if (cents) await service.from('feature_donations').insert({ request_id: id, user_id: who.id, amount_cents: cents, provider: 'manual', provider_ref: `e2e-${run}-${id}` });
    return id;
  };
  await seed(ben, `Printable puzzles ${run}`, 'A PDF I can print for the train.', 'open', 500);
  await seed(ben, `Hint for a whole word ${run}`, null, 'planned', 0);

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

  // Ana finds it from the Me tab and suggests an idea.
  const p = await open(ana);
  await p.goto(`${BASE}/me`, { waitUntil: 'load' });
  await vis(p.getByTestId('open-features')).click();
  await vis(p.getByTestId('feature-title')).fill(`Weekly themed puzzle ${run}`);
  await vis(p.getByTestId('feature-details')).fill('Holidays, sports, movies: a new theme every Sunday.');
  await vis(p.getByTestId('feature-submit')).click();
  await vis(p.getByTestId('feature-sent')).waitFor();
  const { data: mine } = await ana.c.rpc('feature_requests_list');
  const idea = mine.find((r) => r.title === `Weekly themed puzzle ${run}`);
  await vis(p.getByTestId(`feature-status-${idea.id}`)).waitFor();
  if ((await vis(p.getByTestId(`feature-status-${idea.id}`)).innerText()) !== 'Waiting for review') throw new Error('new idea should wait for review');
  await vis(p.getByTestId(`feature-${idea.id}`)).scrollIntoViewIfNeeded();
  await p.screenshot({ path: `${OUT}/features-suggested.png` });
  console.log('✓ Ana suggested an idea; only she sees it, marked "Waiting for review"');

  // Ben can't see it yet.
  const { data: bensView } = await ben.c.rpc('feature_requests_list');
  if (bensView.some((r) => r.id === idea.id)) throw new Error('Ben should not see an unreviewed idea');

  // Moe approves it from Staff tools.
  const m = await open(mo);
  await m.goto(`${BASE}/admin`, { waitUntil: 'load' });
  await m.waitForFunction(() => { const e = document.querySelector('[data-testid="open-feature-reviews"]'); return e && !e.textContent.includes('…'); });
  const count = await vis(m.getByTestId('open-feature-reviews')).innerText();
  console.log(`✓ Staff tools: "${count}"`);
  await vis(m.getByTestId('admin-features')).click();
  await vis(m.getByTestId(`admin-feature-${idea.id}`)).waitFor({ timeout: 15000 });
  await shot(m, 'features-admin-review');
  await vis(m.getByTestId(`admin-feature-approve-${idea.id}`)).click();
  await vis(m.getByTestId('admin-feature-filter-active')).click();
  await vis(m.getByTestId(`admin-feature-${idea.id}`)).waitFor();
  console.log('✓ Moe approved it; it moved to "On the list"');

  // Ben backs it.
  const bp = await open(ben);
  await bp.goto(`${BASE}/features`, { waitUntil: 'load' });
  await vis(bp.getByTestId(`feature-${idea.id}`)).waitFor({ timeout: 15000 });
  await vis(bp.getByTestId(`feature-vote-${idea.id}`)).click();
  await vis(bp.getByTestId(`feature-votes-${idea.id}`)).filter({ hasText: '2' }).waitFor();
  console.log('✓ Ben voted; it now has 2 votes');

  // Moe marks it planned with a note; Ben sees it.
  await vis(m.getByTestId(`admin-feature-edit-${idea.id}`)).click();
  await vis(m.getByTestId(`admin-feature-status-${idea.id}-planned`)).click();
  await vis(m.getByTestId(`admin-feature-note-${idea.id}`)).fill('Coming in January!');
  await shot(m, 'features-admin-edit');
  await vis(m.getByTestId(`admin-feature-save-${idea.id}`)).click();
  await m.waitForTimeout(800);
  await bp.reload({ waitUntil: 'load' });
  await vis(bp.getByTestId(`feature-note-${idea.id}`)).waitFor({ timeout: 15000 });
  const st = await vis(bp.getByTestId(`feature-status-${idea.id}`)).innerText();
  if (st !== 'Planned') throw new Error(`expected Planned, saw ${st}`);
  await vis(bp.getByTestId(`feature-${idea.id}`)).scrollIntoViewIfNeeded();
  await bp.screenshot({ path: `${OUT}/features-list.png` });
  console.log('✓ Ben sees it as Planned with the note "From us: Coming in January!"');
  if ((await bp.getByText(/\$\d/).count()) > 0) throw new Error('players should not see donation amounts');
  console.log('✓ No donation amounts on the players\' list');

  await b.close();
  if (errs.length) { console.log('Page errors:\n' + errs.join('\n')); process.exit(1); }
  console.log('All good');
})().catch((e) => { console.error(e); process.exit(1); });
