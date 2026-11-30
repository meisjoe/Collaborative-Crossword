// Checks for the first round of testing notes: sign-in first, Show others,
// word counts on phrase clues, the two-factor QR code and sign-out after setup.
//   node tests/e2e-feedback-1.cjs <out dir>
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


(async () => {
  const { totp } = await import('./totp.mjs');
  const out = [];
  const b = await chromium.launch();

  // 1. The first screen is sign-in.
  {
    const ctx = await b.newContext({ viewport: { width: 390, height: 844 } });
    const p = await ctx.newPage();
    await p.goto(BASE + '/', { waitUntil: 'load' });
    await p.getByTestId('submit').waitFor({ timeout: 60000 });
    out.push(`first screen: button "${await p.getByTestId('submit').innerText()}", name field ${await p.getByTestId('name').count() ? 'shown' : 'not shown'}`);
    await snap(p, 'sign-in-first');
    await ctx.close();
  }

  const maya = await account('Maya');
  // A puzzle with a phrase answer, to check "(2 words)".
  const phrasePuzzle = sql(`select p.id from puzzles p where p.published and p.size = 15 and exists (select 1 from jsonb_array_elements(p.clues->'across') c where (c->>'words')::int > 1) limit 1`);
  const p = await open(b, maya, { width: 1440, height: 900 });
  await p.getByTestId('submit').click();
  await p.getByTestId('choice-easy').waitFor({ timeout: 60000 });

  // 2. Show others: puzzles visibly change (grid previews), or it says there are no others.
  const ids = async () => (await p.evaluate(() => [...document.querySelectorAll('[data-testid^="choice-"] svg')].map((s) => s.innerHTML.length + ':' + s.querySelectorAll('rect').length).join(',')));
  const before = await ids();
  await snap(p, 'picker-before');
  await p.getByTestId('show-others').click();
  await p.waitForTimeout(2000);
  const after = await ids();
  const note = await p.getByTestId('swap-note').count();
  out.push(`Show others: ${before !== after ? 'grid previews changed' : note ? 'said there are no others' : 'NOTHING VISIBLE CHANGED'} (${before.split(',').length} previews)`);
  await snap(p, 'picker-after');

  // 3. "(2 words)" after phrase clues.
  const { data: g, error } = await maya.client.rpc('start_game', { want_puzzle: phrasePuzzle });
  if (error) throw error;
  await p.goto(`${BASE}/game/${g.id}`, { waitUntil: 'load' });
  await p.getByTestId('grid').waitFor({ timeout: 20000 });
  await p.waitForTimeout(1000);
  const phrase = await p.getByText(/\(\d words\)/).first().innerText().catch(() => '');
  out.push(`phrase clue shows: "${phrase}"`);
  await snap(p, 'word-count');

  // 4. Two-factor QR code fits, and 5. other devices are signed out after setup.
  const other = await open(b, maya, { width: 390, height: 844 });
  await other.getByTestId('submit').click();
  await other.getByTestId('choice-easy').waitFor({ timeout: 60000 });
  const live = () => Number(sql(`select count(*) from auth.sessions s where s.user_id = '${maya.id}' and exists (select 1 from auth.refresh_tokens r where r.session_id = s.id and not r.revoked)`));
  const sessionsBefore = live();
  await p.setViewportSize({ width: 390, height: 844 });
  await p.goto(`${BASE}/two-factor`, { waitUntil: 'load' });
  await p.getByTestId('setup-two-factor').click();
  await p.getByTestId('totp-secret').waitFor({ timeout: 20000 });
  const qr = await p.evaluate(() => {
    const svg = document.querySelector('svg[viewBox]');
    const rects = [...document.querySelectorAll('svg rect')];
    if (!svg) return 'no viewBox: would be cropped';
    const box = svg.getBoundingClientRect();
    const outside = rects.filter((r) => { const b = r.getBoundingClientRect(); return b.right > box.right + 0.5 || b.bottom > box.bottom + 0.5; }).length;
    return `${Math.round(box.width)}px, ${outside} of ${rects.length} squares outside the frame`;
  });
  out.push(`QR code: ${qr}`);
  await snap(p, 'qr');
  const secret = (await p.getByTestId('totp-secret').innerText()).trim();
  await p.getByTestId('setup-code').fill(totp(secret));
  await p.getByTestId('setup-confirm').click();
  await p.getByTestId('codes-saved').click();
  await p.getByTestId('two-factor-done').waitFor({ timeout: 20000 });
  out.push(`after turning on two-factor: sessions ${sessionsBefore} -> ${live()}; message: "${(await p.getByTestId('two-factor-done').innerText()).split('\n')[0]}"`);
  await snap(p, 'two-factor-done');

  console.log(out.join('\n'));
  console.log(errs.length ? 'ERRORS:\n' + errs.join('\n') : 'No page errors');
  await b.close();
})().catch((e) => { console.error('FAILED', e.message.split('\n')[0]); console.log(errs.join('\n')); process.exit(1); });
