// The daily puzzle email: a checkbox at the bottom of the Solved! card opts in;
// Notification settings shows it; the email's unsubscribe link turns it off.
//   node tests/e2e-daily-email.cjs <screenshot folder>
const { chromium, devices } = require('playwright');
const { execSync } = require('child_process');
const { createClient } = require('@supabase/supabase-js');
const BASE = process.env.BASE || 'http://localhost:8081', OUT = process.argv[2] || '.';
const run = Date.now().toString(36);
const status = JSON.parse(execSync('npx supabase status -o json', { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }));
const sql = (q) => execSync(`psql "${status.DB_URL}" -tA -v ON_ERROR_STOP=1`, { input: q, encoding: 'utf8' }).trim();
const errs = [];
const vis = (l) => l.filter({ visible: true }).first();

(async () => {
  const c = createClient(status.API_URL, status.ANON_KEY, { auth: { persistSession: false } });
  const email = `dmail-${run}@example.com`;
  const { data } = await c.auth.signUp({ email, password: 'correct-horse-battery', options: { data: { display_name: `Daisy ${run}` } } });
  const me = data.user.id;

  const b = await chromium.launch();
  const { defaultBrowserType, ...iphone } = devices['iPhone 13'];
  const p = await (await b.newContext(iphone)).newPage();
  p.on('pageerror', (e) => errs.push(e.message));
  await p.goto(BASE + '/', { waitUntil: 'load' });
  await p.getByTestId('email').fill(email); await p.getByTestId('password').fill('correct-horse-battery'); await p.getByTestId('submit').click();
  await vis(p.getByTestId('daily-play')).waitFor({ timeout: 30000 });
  console.log(`✓ Play tab: "${await vis(p.getByTestId('daily-status')).innerText()}"`);
  await p.screenshot({ path: `${OUT}/daily-card.png` });
  await vis(p.getByTestId('daily-play')).click();
  await p.waitForURL(/\/game\//, { timeout: 15000 });
  const gameId = p.url().split('/game/')[1].split('?')[0];
  await vis(p.getByTestId('grid')).waitFor({ timeout: 20000 });
  console.log(`✓ opened today's daily: "${await p.title()}"`);
  // Fill all but one square from the server side, type the last one.
  const pz = sql(`select puzzle_id from games where id = '${gameId}'`);
  const sol = sql(`select solution from puzzle_solutions where puzzle_id = '${pz}'`);
  const open = [...sol].map((ch, i) => (ch === '#' ? null : i)).filter((i) => i !== null);
  const last = open[0];
  sql(`insert into game_cells (game_id, idx, letter, filled_by) values ${open.slice(1).map((i) => `('${gameId}', ${i}, '${sol[i]}', '${me}')`).join(',')}`);
  await p.reload({ waitUntil: 'load' });
  await vis(p.getByTestId(`cell-${last}`)).click();
  await p.keyboard.type(sol[last]);
  await vis(p.getByTestId('completion')).waitFor({ timeout: 20000 });
  const box = vis(p.getByTestId('daily-email-optin'));
  await box.waitFor({ timeout: 15000 });
  if (sql(`select coalesce((select daily_email from notification_prefs where user_id = '${me}'), false)`) !== 'f') throw new Error('should start off');
  await box.click();
  for (let i = 0; i < 30 && sql(`select daily_email from notification_prefs where user_id = '${me}'`) !== 't'; i++) await p.waitForTimeout(200);
  if (sql(`select daily_email from notification_prefs where user_id = '${me}'`) !== 't') throw new Error('pref not saved');
  console.log('✓ ticked "Email me each morning" on the Solved! card; saved');
  await box.scrollIntoViewIfNeeded();
  await p.screenshot({ path: `${OUT}/daily-email-optin.png` });

  await p.goto(`${BASE}/notifications`, { waitUntil: 'load' });
  const sw = vis(p.getByTestId('pref-daily_email'));
  await sw.waitFor({ timeout: 15000 });
  await sw.scrollIntoViewIfNeeded();
  console.log(`✓ Notification settings shows the daily email switch (on: ${sql(`select daily_email from notification_prefs where user_id = '${me}'`)})`);
  await p.screenshot({ path: `${OUT}/daily-email-settings.png` });

  const token = sql(`select daily_email_token from notification_prefs where user_id = '${me}'`);
  const q = await (await b.newContext(iphone)).newPage();
  await q.goto(`${BASE}/unsubscribe?t=${token}`, { waitUntil: 'load' });
  await vis(q.getByTestId('unsubscribe-result')).waitFor({ timeout: 20000 });
  if (sql(`select daily_email from notification_prefs where user_id = '${me}'`) !== 'f') throw new Error('unsubscribe failed');
  console.log(`✓ signed-out unsubscribe link: "${(await vis(q.getByTestId('unsubscribe-result')).innerText()).slice(0, 60)}..."`);
  await q.screenshot({ path: `${OUT}/daily-email-unsubscribed.png` });
  console.log(errs.length ? 'ERRORS:\n' + errs.join('\n') : 'No page errors');
  await b.close();
  if (errs.length) process.exit(1);
})().catch((e) => { console.error('FAILED', e.message.split('\n')[0]); console.log(errs.join('\n')); process.exit(1); });
