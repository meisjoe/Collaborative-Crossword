// Wide web layout: top bar with account menu, sidebar with solo puzzle and
// groups; narrow windows keep the bottom tabs.
//   node tests/e2e-shell.cjs <out dir>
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
  const maya = await account('Maya'), theo = await account('Theo'), ana = await account('Ana');
  for (const f of [theo, ana]) await f.client.rpc('add_friend_by_code', { code: maya.profile.friend_code });
  const { data: g1 } = await maya.client.rpc('create_group', { group_name: 'Sunday Solvers', member_ids: [theo.id, ana.id] });
  const { data: g2 } = await maya.client.rpc('create_group', { group_name: 'Work Lunch Crew', member_ids: [theo.id] });
  const { data: gg } = await maya.client.rpc('start_game', { g: g1.id, want_size: 15, want_difficulty: 'medium' });
  const sol = sql(`select s.solution from puzzle_solutions s where s.puzzle_id = '${gg.puzzle_id}'`);
  const rows = [...sol].map((ch, i) => (ch === '#' ? null : { game_id: gg.id, idx: i, letter: ch })).filter(Boolean).slice(0, 70);
  await theo.client.from('game_cells').upsert(rows);
  await theo.client.from('messages').insert({ group_id: g2.id, user_id: theo.id, body: 'Lunch puzzle at 12:30?' });
  const { data: solo } = await maya.client.rpc('start_game', { want_size: 15, want_difficulty: 'easy' });
  const out = [];
  const b = await chromium.launch();
  const p = await open(b, maya, { width: 1440, height: 900 });
  await p.getByTestId('submit').click();
  await p.getByTestId('sidebar').waitFor({ timeout: 60000 });
  await p.getByTestId(`sidebar-group-${g1.id}`).waitFor({ timeout: 20000 });
  out.push(`tab bar hidden on wide web: ${!(await p.getByText('Groups', { exact: true }).filter({ visible: true }).count())}`);
  out.push(`sidebar solo: ${(await p.getByTestId('sidebar-solo').innerText()).replace(/\n/g, ' | ')}`);
  await snap(p, 'shell-play');
  await p.getByTestId('account-menu').click();
  await p.getByTestId('account-menu-panel').waitFor();
  await snap(p, 'shell-account-menu');
  await p.getByTestId('menu-notifications').click();
  await p.waitForURL(/notifications/);
  out.push('menu → Notifications opens ' + p.url().replace(BASE, ''));
  // A group with a puzzle going opens that puzzle; one without opens its page to start one.
  await p.getByTestId(`sidebar-group-${g1.id}`).click();
  await p.waitForURL(new RegExp(`/game/${gg.id}`));
  await p.getByTestId('grid').filter({ visible: true }).first().waitFor({ timeout: 20000 });
  out.push('group with a puzzle going opens ' + p.url().replace(BASE, '').replace(gg.id, '<its puzzle>'));
  await p.getByTestId(`sidebar-group-${g2.id}`).click();
  await p.waitForURL(/\/group\//);
  await p.getByTestId('choice-easy').filter({ visible: true }).first().waitFor({ timeout: 20000 });
  await snap(p, 'shell-group');
  await p.getByTestId('sidebar-solo').click();
  await p.getByTestId('grid').filter({ visible: true }).first().waitFor({ timeout: 20000 });
  await snap(p, 'shell-solo-puzzle');
  await p.goto(`${BASE}/game/${gg.id}`, { waitUntil: 'load' });
  await p.getByTestId('grid').waitFor({ timeout: 20000 });
  const over = await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  out.push(`group puzzle beside the sidebar: ${over > 0 ? `OVERFLOWS by ${over}px` : 'fits'}`);
  await snap(p, 'shell-group-puzzle');
  await p.setViewportSize({ width: 900, height: 900 });
  await p.goto(BASE + '/', { waitUntil: 'load' });
  await p.getByTestId('choice-easy').waitFor({ timeout: 30000 });
  await p.waitForTimeout(800);
  out.push(`narrow window (900px): sidebar ${await p.getByTestId('sidebar').count() ? 'SHOWN' : 'hidden'}, tabs ${await p.getByText('Groups', { exact: true }).filter({ visible: true }).count() ? 'shown' : 'MISSING'}`);
  await snap(p, 'narrow-tabs');
  console.log(out.join('\n'));
  console.log(errs.length ? 'ERRORS:\n' + errs.join('\n') : 'No page errors');
  await b.close();
})().catch((e) => { console.error('FAILED', e.message.split('\n')[0]); console.log(errs.join('\n')); process.exit(1); });
