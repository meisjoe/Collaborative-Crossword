// Screenshot walkthrough of the app on a phone, with two players (Maya on a
// phone, Theo on a laptop) solving a generated puzzle together.
//   node tests/walkthrough.cjs <out dir>        (SCHEME=dark for dark mode)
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
  const maya = await account('Maya'), theo = await account('Theo'), ana = await account('Ana');
  await theo.client.rpc('add_friend_by_code', { code: maya.profile.friend_code });
  await ana.client.rpc('add_friend_by_code', { code: maya.profile.friend_code });
  const { data: grp } = await maya.client.rpc('create_group', { group_name: 'Sunday Solvers', member_ids: [theo.id, ana.id] });

  const b = await chromium.launch();
  const phone = await open(b, maya, { width: 390, height: 844 });
  // 1. Sign in
  await snap(phone, 'sign-in');
  await phone.getByTestId('submit').click();
  await phone.getByTestId('choice-expert').waitFor({ timeout: 30000 });
  // 2. Picking a puzzle
  await snap(phone, 'play');

  // 3. A group puzzle: Maya starts a Medium for Sunday Solvers.
  await phone.goto(`${BASE}/group/${grp.id}`, { waitUntil: 'load' });
  await phone.getByTestId('choice-medium').waitFor({ timeout: 30000 });
  await snap(phone, 'group');
  await phone.getByTestId('choice-medium').click();
  await phone.getByTestId('grid').waitFor({ timeout: 20000 });
  const gameId = phone.url().split('/game/')[1];
  const { data: game } = await admin.from('games').select('puzzle_id').eq('id', gameId).single();
  const sol = sql(`select solution from puzzle_solutions where puzzle_id = '${game.puzzle_id}'`);
  const words = JSON.parse(sql(`select json_agg(json_build_object('dir', dir, 'number', number, 'cells', cells) order by dir, number) from puzzle_words where puzzle_id = '${game.puzzle_id}'`));

  // Theo joins from his laptop and fills two Down answers.
  const laptop = await open(b, theo, { width: 1280, height: 860 });
  await laptop.getByTestId('submit').click();
  await laptop.getByText('New puzzle').waitFor({ timeout: 30000 });
  await laptop.goto(`${BASE}/game/${gameId}`, { waitUntil: 'load' });
  await laptop.getByTestId('grid').waitFor({ timeout: 20000 });
  const downs = words.filter((w) => w.dir === 'down').slice(1, 3);
  for (const w of downs) {
    for (const i of w.cells) await theo.client.from('game_cells').upsert({ game_id: gameId, idx: i, letter: sol[i] });
  }
  await laptop.getByTestId(`cell-${downs[0].cells[0]}`).click();
  // Maya types the first two Across answers on her phone keyboard.
  for (const w of words.filter((x) => x.dir === 'across').slice(0, 2)) {
    await phone.getByTestId(`cell-${w.cells[0]}`).click();
    for (const i of w.cells) await phone.keyboard.type(sol[i]);
  }
  await snap(phone, 'solving-together');

  // 4. Chat (phones open it from the chat icon)
  await ana.client.from('messages').insert({ group_id: grp.id, game_id: gameId, user_id: ana.id, body: 'Joining after dinner! Save me the bottom corner 🙂' });
  await theo.client.from('messages').insert({ group_id: grp.id, game_id: gameId, user_id: theo.id, body: 'Got 2 and 3 down. The NE corner is brutal' });
  await phone.getByTestId('toggle-chat').click();
  await phone.getByTestId('chat-input').fill('Nice! I have the top row');
  await phone.getByTestId('chat-send').click();
  await snap(phone, 'chat');
  await phone.getByTestId('toggle-chat').click();

  // 5. Help, each option costing points
  await phone.getByTestId('help').click();
  await phone.getByTestId('help-menu').waitFor();
  await snap(phone, 'help');
  await phone.keyboard.press('Escape');
  await phone.goto(BASE + '/', { waitUntil: 'load' });

  // 6. Expert: a 21x21
  await phone.getByTestId('choice-expert').waitFor({ timeout: 30000 });
  await phone.getByTestId('choice-expert').click();
  await phone.getByTestId('grid').waitFor({ timeout: 20000 });
  const exId = phone.url().split('/game/')[1];
  const { data: ex } = await admin.from('games').select('puzzle_id').eq('id', exId).single();
  const exSol = sql(`select solution from puzzle_solutions where puzzle_id = '${ex.puzzle_id}'`);
  const exWord = JSON.parse(sql(`select json_build_object('cells', cells) from puzzle_words where puzzle_id = '${ex.puzzle_id}' and dir = 'across' order by number limit 1`));
  await phone.getByTestId(`cell-${exWord.cells[0]}`).click();
  for (const i of exWord.cells) await phone.keyboard.type(exSol[i]);
  await snap(phone, 'expert');

  // 7. Leaderboard (this week's points are made-up demo numbers, settled directly)
  sql(`delete from score_events where dir = 'demo'`);
  const week = sql(`select player_week('${maya.id}')`);
  const region = sql(`select region from profiles where id = '${maya.id}'`);
  for (const [u, pts] of [[maya, 214], [theo, 187], [ana, 96]]) {
    sql(`insert into score_events (user_id, game_id, puzzle_id, dir, number, base_points, points, settled, settled_at, week, region)
         values ('${u.id}', '${gameId}', '${game.puzzle_id}', 'demo', ${pts}, ${pts}, ${pts}, true, now(), '${week}', '${region}')`);
  }
  await phone.goto(BASE + '/', { waitUntil: 'load' });
  await phone.getByTestId('choice-easy').waitFor({ timeout: 30000 });
  await tab(phone, 'Leaders');
  await phone.getByTestId('my-row').first().waitFor({ timeout: 20000 });
  await snap(phone, 'leaderboard');

  // 8. Me: account, ways to sign in, sign out options
  await tab(phone, 'Me');
  await phone.getByTestId('sign-out-others').waitFor({ timeout: 20000 });
  await snap(phone, 'me');

  // 9. Offline: saved puzzles and games
  await tab(phone, 'Play');
  await phone.waitForTimeout(1500);
  await phone.context().setOffline(true);
  await phone.getByText("You're offline").waitFor({ timeout: 30000 });
  await snap(phone, 'offline');

  sql(`delete from score_events where dir = 'demo' and game_id = '${gameId}'`);
  console.log(`${shot} screenshots in ${OUT}`);
  console.log(errs.length ? 'ERRORS:\n' + errs.join('\n') : 'No page errors');
  await b.close();
})().catch((e) => { console.error('FAILED', e.message.split('\n')[0]); console.log(errs.join('\n')); process.exit(1); });
