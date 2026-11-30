// Unread chat badges: on the puzzle's chat button, the group card and the Groups tab.
//   node tests/e2e-unread.cjs <out dir>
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


const vis = (p, text) => p.getByText(text, { exact: true }).filter({ visible: true }).first();
(async () => {
  const maya = await account('Maya'), theo = await account('Theo');
  await theo.client.rpc('add_friend_by_code', { code: maya.profile.friend_code });
  const { data: grp } = await maya.client.rpc('create_group', { group_name: 'Sunday Solvers', member_ids: [theo.id] });
  const { data: game, error } = await maya.client.rpc('start_game', { g: grp.id, want_size: 15, want_difficulty: 'medium' });
  if (error) throw error;
  const say = async (body) => { const r = await theo.client.from('messages').insert({ group_id: grp.id, game_id: game.id, user_id: theo.id, body }); if (r.error) throw r.error; };
  const out = [];
  const b = await chromium.launch();
  const p = await open(b, maya, { width: 390, height: 844 });
  await p.getByTestId('submit').click();
  await p.getByTestId('choice-easy').waitFor({ timeout: 60000 });

  // In the puzzle: messages from Theo show as a count on the chat button.
  await p.goto(`${BASE}/game/${game.id}`, { waitUntil: 'load' });
  await p.getByTestId('grid').waitFor({ timeout: 20000 });
  await p.waitForTimeout(2500);
  await say('Got 2 down!');
  await say('NE corner is brutal');
  await p.getByTestId('chat-unread').waitFor({ timeout: 20000 });
  out.push(`puzzle chat button shows ${await p.getByTestId('chat-unread').innerText()} unread`);
  await snap(p, 'unread-puzzle');
  await p.getByTestId('toggle-chat').click();
  await p.getByText('NE corner is brutal').waitFor();
  await p.getByTestId('toggle-chat').click();
  await p.waitForTimeout(800);
  out.push(`after opening the chat: badge ${await p.getByTestId('chat-unread').count() ? 'still there' : 'gone'}`);

  // On the Groups tab: a count on the group card and on the tab.
  await p.goto(BASE + '/', { waitUntil: 'load' });
  await p.getByTestId('choice-easy').waitFor({ timeout: 30000 });
  await vis(p, 'Groups').click();
  await p.getByTestId(`group-${grp.id}`).waitFor({ timeout: 20000 });
  await p.waitForTimeout(1500);
  await say('Anyone around?');
  await p.getByTestId(`unread-${grp.id}`).waitFor({ timeout: 20000 });
  out.push(`group card shows ${await p.getByTestId(`unread-${grp.id}`).innerText()} unread`);
  await snap(p, 'unread-groups');
  console.log(out.join('\n'));
  console.log(errs.length ? 'ERRORS:\n' + errs.join('\n') : 'No page errors');
  await b.close();
})().catch((e) => { console.error('FAILED', e.message.split('\n')[0]); process.exit(1); });
