// Help sits beside the clue bar; the phone grid zooms with a two-finger pinch
// (and Ctrl + scroll / trackpad pinch on a computer).
//   node tests/e2e-pinch.cjs <out dir>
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
  await p.getByTestId('email').fill(who.email);
  await p.getByTestId('password').fill(PASSWORD);
  return p;
}
const snap = async (p, name) => {
  await p.waitForTimeout(700);
  await p.screenshot({ path: `${OUT}/${String(++shot).padStart(2, '0')}-${name}.png` });
};
const tab = (p, label) => p.getByText(label, { exact: true }).last().click();


const { devices } = require('playwright');
(async () => {
  const maya = await account('Maya');
  const { data: game, error } = await maya.client.rpc('start_game', { want_size: 15, want_difficulty: 'easy' });
  if (error) throw error;
  const out = [];
  const b = await chromium.launch();
  const ctx = await b.newContext({ ...devices['iPhone 13'], timezoneId: 'America/New_York' });
  const p = await ctx.newPage();
  p.on('pageerror', (e) => errs.push(e.message));
  await p.goto(BASE + '/', { waitUntil: 'load' });
  await p.getByTestId('email').fill(maya.email); await p.getByTestId('password').fill(PASSWORD);
  await p.getByTestId('submit').click();
  await p.getByTestId('choice-easy').waitFor({ timeout: 60000 });
  await p.goto(`${BASE}/game/${game.id}`, { waitUntil: 'load' });
  await p.getByTestId('grid').waitFor({ timeout: 20000 });
  await p.waitForTimeout(800);

  // Help beside the clue bar.
  const bar = await p.getByTestId('clue-bar').boundingBox();
  const help = await p.getByTestId('help').boundingBox();
  out.push(`Help button: ${help.x > bar.x + bar.width && Math.abs(help.y + help.height / 2 - (bar.y + bar.height / 2)) < 40 ? 'right of the clue, in line' : 'NOT beside the clue'}`);
  await snap(p, 'help-beside-clue');

  const size = () => p.evaluate(() => Math.round(document.querySelector('[data-testid^="cell-"]').getBoundingClientRect().width));
  const before = await size();
  // A two-finger pinch, through the browser's touch input.
  const cdp = await ctx.newCDPSession(p);
  const vp = await p.getByTestId('grid-viewport').boundingBox();
  const cx = vp.x + vp.width / 2, cy = vp.y + vp.height / 2;
  const pinchTo = async (from, to) => {
    const pts = (d) => [{ x: cx - d / 2, y: cy, id: 1 }, { x: cx + d / 2, y: cy, id: 2 }];
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: pts(from) });
    for (let k = 1; k <= 8; k++) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: pts(from + ((to - from) * k) / 8) });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await p.waitForTimeout(400);
  };
  await pinchTo(80, 180);
  const bigger = await size();
  await snap(p, 'pinched-in');
  await pinchTo(240, 40);
  const smaller = await size();
  await snap(p, 'pinched-out');
  out.push(`pinch: squares ${before}px -> spread fingers ${bigger}px -> pinch together ${smaller}px (whole grid)`);
  await p.getByTestId('zoom-toggle').tap();
  await p.waitForTimeout(400);
  out.push(`zoom button after pinching: squares ${await size()}px`);
  await ctx.close();

  // A narrow laptop window: Ctrl + scroll (what a trackpad pinch sends).
  const lp = await open(b, maya, { width: 600, height: 800 });
  await lp.getByTestId('submit').click();
  await lp.getByTestId('choice-easy').waitFor({ timeout: 60000 });
  await lp.goto(`${BASE}/game/${game.id}`, { waitUntil: 'load' });
  await lp.getByTestId('grid').waitFor({ timeout: 20000 });
  await lp.waitForTimeout(800);
  const s0 = await lp.evaluate(() => Math.round(document.querySelector('[data-testid^="cell-"]').getBoundingClientRect().width));
  const g = await lp.getByTestId('grid-viewport').boundingBox();
  await lp.mouse.move(g.x + g.width / 2, g.y + g.height / 2);
  await lp.keyboard.down('Control');
  for (let k = 0; k < 5; k++) await lp.mouse.wheel(0, -40);
  await lp.keyboard.up('Control');
  await lp.waitForTimeout(400);
  const s1 = await lp.evaluate(() => Math.round(document.querySelector('[data-testid^="cell-"]').getBoundingClientRect().width));
  out.push(`laptop Ctrl + scroll: squares ${s0}px -> ${s1}px`);
  console.log(out.join('\n'));
  console.log(errs.length ? 'ERRORS:\n' + errs.join('\n') : 'No page errors');
  await b.close();
})().catch((e) => { console.error('FAILED', e.message.split('\n')[0]); console.log(errs.join('\n')); process.exit(1); });
