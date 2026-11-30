// Layout at different screen widths: every main screen, checked for sideways
// overflow, with screenshots.
//   node tests/e2e-sizes.cjs <out dir>
const { chromium } = require('playwright');
const { execSync } = require('child_process');
const { createClient } = require('@supabase/supabase-js');
const BASE = process.env.BASE || 'http://localhost:8081', OUT = process.argv[2];
const run = Date.now().toString(36);
const status = JSON.parse(execSync('npx supabase status -o json', { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }));
const admin = createClient(status.API_URL, status.SERVICE_ROLE_KEY, { auth: { persistSession: false } });
const sql = (q) => execSync(`psql "${status.DB_URL}" -tA -v ON_ERROR_STOP=1`, { input: q, encoding: 'utf8' }).trim();
const PASSWORD = 'correct-horse-battery';
const errs = [];
let shot = 0;

async function account(name) {
  const client = createClient(status.API_URL, status.ANON_KEY, { auth: { persistSession: false } });
  const email = `${name.toLowerCase()}-${run}@example.com`;
  const { data, error } = await client.auth.signUp({ email, password: PASSWORD, options: { data: { display_name: name } } });
  if (error) throw error;
  await client.from('profiles').update({ time_zone: 'America/New_York' }).eq('id', data.user.id);
  const { data: profile } = await client.from('profiles').select('*').eq('id', data.user.id).single();
  await admin.from('subscriptions').insert({ user_id: data.user.id, active_until: new Date(Date.now() + 864e5).toISOString(), source: 'web' });
  return { client, id: data.user.id, email, profile, name };
}
async function open(browser, who, viewport) {
  const ctx = await browser.newContext({ viewport, deviceScaleFactor: 2, timezoneId: 'America/New_York', colorScheme: process.env.SCHEME || 'light' });
  const p = await ctx.newPage();
  p.on('pageerror', (e) => errs.push(`${who.name}: ${e.message}`));
  p.on('dialog', (d) => d.accept());
  await p.goto(BASE + '/', { waitUntil: 'load' });
  await p.getByTestId('switch-mode').click();
  await p.getByTestId('email').fill(who.email);
  await p.getByTestId('password').fill(PASSWORD);
  return p;
}
const snap = async (p, name) => {
  await p.waitForTimeout(700);
  await p.screenshot({ path: `${OUT}/${String(++shot).padStart(2, '0')}-${name}.png` });
};
const tab = (p, label) => p.getByText(label, { exact: true }).last().click();


const WIDTHS = [[320, 640, 'small phone'], [390, 844, 'phone'], [768, 1024, 'tablet'], [1024, 768, 'small laptop'], [1440, 900, 'laptop'], [1920, 1080, 'big screen']];
(async () => {
  const maya = await account('Maya'), theo = await account('Theo');
  await theo.client.rpc('add_friend_by_code', { code: maya.profile.friend_code });
  const { data: grp } = await maya.client.rpc('create_group', { group_name: 'Sunday Solvers', member_ids: [theo.id] });
  const { data: g15 } = await maya.client.rpc('start_game', { g: grp.id, want_size: 15, want_difficulty: 'medium' });
  const { data: g21 } = await maya.client.rpc('start_game', { want_difficulty: 'expert' });
  await theo.client.from('messages').insert({ group_id: grp.id, user_id: theo.id, body: 'Got 2 down!' });
  const b = await chromium.launch();
  const p = await open(b, maya, { width: 390, height: 844 });
  await p.getByTestId('submit').click();
  await p.getByTestId('choice-easy').waitFor({ timeout: 60000 });
  const pages = [['play', '/'], ['group', `/group/${grp.id}`], ['puzzle-15', `/game/${g15.id}`], ['puzzle-21', `/game/${g21.id}`], ['leaders', '/leaders'], ['me', '/me']];
  const problems = [];
  for (const [w, h, label] of WIDTHS) {
    await p.setViewportSize({ width: w, height: h });
    for (const [name, path] of pages) {
      await p.goto(BASE + path, { waitUntil: 'load' });
      await p.waitForTimeout(name.startsWith('puzzle') ? 2500 : 1800);
      const m = await p.evaluate(() => {
        const W = window.innerWidth;
        const wide = [...document.querySelectorAll('body *')].filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.right > W + 1 && getComputedStyle(e).position !== 'fixed'; });
        const cell = document.querySelector('[data-testid^="cell-"]');
        return { scroll: document.documentElement.scrollWidth, W, over: wide.length, cell: cell ? Math.round(cell.getBoundingClientRect().width) : null };
      });
      const note = `${label} ${w}px ${name}: ${m.scroll > m.W ? `SCROLLS SIDEWAYS (${m.scroll}px)` : 'fits'}${m.cell ? `, squares ${m.cell}px` : ''}`;
      if (m.scroll > m.W) problems.push(note);
      console.log(note);
      await p.screenshot({ path: `${OUT}/${w}-${name}.png` });
    }
  }
  // A tablet browser (touch only, no keys): the on-screen keyboard must show, and typing works.
  const { devices } = require('playwright');
  for (const name of ['iPad (gen 7)', 'iPad (gen 7) landscape']) {
    const ctx = await b.newContext({ ...devices[name], timezoneId: 'America/New_York' });
    const t = await ctx.newPage();
    t.on('pageerror', (e) => errs.push(`${name}: ${e.message}`));
    await t.goto(BASE + '/', { waitUntil: 'load' });
    await t.getByTestId('switch-mode').click();
    await t.getByTestId('email').fill(maya.email); await t.getByTestId('password').fill(PASSWORD);
    await t.getByTestId('submit').click();
    await t.getByTestId('choice-easy').waitFor({ timeout: 60000 });
    await t.goto(`${BASE}/game/${g15.id}`, { waitUntil: 'load' });
    await t.getByTestId('grid').waitFor({ timeout: 20000 });
    const hasKeys = await t.getByTestId('key-Q').isVisible().catch(() => false);
    if (hasKeys) await t.getByTestId('key-Q').tap();
    await t.waitForTimeout(800);
    const typed = await t.evaluate(() => [...document.querySelectorAll('[data-testid^="cell-"]')].some((c) => c.innerText.includes('Q')));
    const note = `${name}: on-screen keyboard ${hasKeys ? 'shown' : 'MISSING'}, tapping Q ${typed ? 'types it' : 'does NOT type'}`;
    if (!hasKeys || !typed) problems.push(note);
    console.log(note);
    await t.screenshot({ path: `${OUT}/${name.replace(/[^a-z0-9]+/gi, '-')}-puzzle.png` });
    await ctx.close();
  }
  console.log(problems.length ? `\n${problems.length} problem(s)` : '\nEverything fits at every width');
  console.log(errs.length ? 'ERRORS:\n' + errs.join('\n') : 'No page errors');
  await b.close();
  if (problems.length) process.exit(1);
})().catch((e) => { console.error('FAILED', e.message.split('\n')[0]); process.exit(1); });
