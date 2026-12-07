// Groups open straight into their puzzle in progress (else the group page to
// start one); group settings sit behind a cog on the group and puzzle screens.
//   node tests/e2e-group-nav.cjs <out dir>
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


const vis = (p, text) => p.getByText(text, { exact: true }).filter({ visible: true }).first();
(async () => {
  const maya = await account('Maya'), theo = await account('Theo');
  await theo.client.rpc('add_friend_by_code', { code: maya.profile.friend_code });
  const { data: busy } = await maya.client.rpc('create_group', { group_name: 'Sunday Solvers', member_ids: [theo.id] });
  const { data: idle } = await maya.client.rpc('create_group', { group_name: 'Quiet Group', member_ids: [theo.id] });
  const { data: game, error } = await maya.client.rpc('start_game', { g: busy.id, want_size: 15, want_difficulty: 'medium' });
  if (error) throw error;
  const out = [];
  const b = await chromium.launch();

  // Phone: Groups tab.
  const p = await open(b, maya, { width: 390, height: 844 });
  await p.getByTestId('submit').click();
  await p.getByTestId('choice-easy').waitFor({ timeout: 60000 });
  await vis(p, 'Groups').click();
  await p.getByTestId(`group-${busy.id}`).click();
  await p.waitForURL(/\/game\//, { timeout: 20000 });
  out.push(`phone: group with a puzzle going opens ${p.url().includes(game.id) ? 'its puzzle' : 'SOMETHING ELSE: ' + p.url()}`);
  await p.getByTestId('grid').waitFor({ timeout: 20000 });
  out.push(`phone puzzle header: chat bubble ${await p.getByTestId('toggle-chat').count() ? 'yes' : 'NO'}, menu ${await p.getByTestId('game-menu').count() ? 'yes' : 'NO'}, group button ${await p.getByTestId('game-groups').count() ? 'yes' : 'NO'}`);
  await snap(p, 'phone-puzzle-header');
  await p.getByTestId('game-groups').click();
  await p.getByTestId('game-groups-panel').waitFor({ timeout: 10000 });
  await snap(p, 'phone-group-menu');
  await p.getByTestId('group-settings').click();
  await p.waitForURL(/\/settings$/, { timeout: 20000 });
  await p.getByTestId('share-invite').waitFor({ timeout: 20000 });
  out.push('phone: group button → Group settings (colors, members, invite)');
  await snap(p, 'phone-settings');
  await p.goto(BASE + '/groups', { waitUntil: 'load' });
  await p.getByTestId(`group-${idle.id}`).click();
  await p.waitForURL(new RegExp(`/group/${idle.id}$`), { timeout: 20000 });
  await p.getByTestId('choice-easy').filter({ visible: true }).first().waitFor({ timeout: 20000 });
  out.push('phone: group with no puzzle opens the group page to start one');
  await snap(p, 'phone-group-start');

  // Desktop: sidebar and the cog in the header.
  await p.setViewportSize({ width: 1440, height: 900 });
  await p.goto(BASE + '/', { waitUntil: 'load' });
  await p.getByTestId(`sidebar-group-${busy.id}`).click();
  await p.waitForURL(/\/game\//, { timeout: 20000 });
  await p.getByTestId('grid').waitFor({ timeout: 20000 });
  out.push(`desktop: sidebar group opens its puzzle; cog on its sidebar row ${await p.getByTestId(`sidebar-settings-${busy.id}`).count() ? 'shown' : 'MISSING'}, header cog ${await p.getByTestId('group-settings').filter({ visible: true }).count() ? 'STILL SHOWN' : 'gone'}`);
  await p.getByTestId(`sidebar-group-${idle.id}`).hover();
  out.push(`desktop: pointing at another group shows its cog: ${await p.getByTestId(`sidebar-settings-${idle.id}`).count() ? 'yes' : 'NO'}`);
  await p.getByTestId(`sidebar-group-${busy.id}`).hover();
  await snap(p, 'desktop-puzzle');
  await p.getByTestId(`sidebar-settings-${busy.id}`).click();
  await p.waitForURL(/\/settings$/, { timeout: 20000 });
  await p.getByTestId('share-invite').waitFor({ timeout: 20000 });
  out.push('desktop: sidebar cog opens group settings');
  console.log(out.join('\n'));
  console.log(errs.length ? 'ERRORS:\n' + errs.join('\n') : 'No page errors');
  await b.close();
})().catch((e) => { console.error('FAILED', e.message.split('\n')[0]); console.log(errs.join('\n')); process.exit(1); });
