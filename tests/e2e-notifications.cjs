// Notification settings: Me > Notification settings, toggles saved on the server.
//   node tests/e2e-notifications.cjs <out dir>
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


(async () => {
  const maya = await account('Maya');
  const b = await chromium.launch();
  const p = await open(b, maya, { width: 390, height: 844 });
  await p.getByTestId('submit').click();
  await p.getByTestId('choice-easy').waitFor({ timeout: 60000 });
  await tab(p, 'Me');
  await p.getByTestId('open-notifications').click();
  await p.getByTestId('pref-chat').waitFor({ timeout: 20000 });
  await p.getByTestId('pref-friend_solving').click();
  await p.waitForTimeout(1500);
  const saved = sql(`select friend_solving, chat from notification_prefs where user_id = '${maya.id}'`);
  console.log(`after switching off "Friends solving": friend_solving|chat on the server = ${saved}`);
  console.log(`web says: ${await p.getByTestId('push-state').innerText()}`);
  await snap(p, 'notification-settings');
  console.log(errs.length ? 'ERRORS:\n' + errs.join('\n') : 'No page errors');
  await b.close();
  if (saved !== 'f|t') process.exit(1);
})().catch((e) => { console.error('FAILED', e.message.split('\n')[0]); process.exit(1); });
