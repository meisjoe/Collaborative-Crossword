// Several devices: a phone whose clock is off still scores, a group board
// catches up after a dropped connection, and two tabs don't lose or repeat letters.
const { chromium } = require('playwright');
const { execSync } = require('child_process');
const { createClient } = require('@supabase/supabase-js');
const BASE = process.env.BASE || 'http://localhost:8081', OUT = process.argv[2];
const run = Date.now().toString(36);
const errs = [];
const status = JSON.parse(execSync('npx supabase status -o json', { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }));
const sql = (q) => execSync(`psql "${status.DB_URL}" -tA -v ON_ERROR_STOP=1`, { input: q, encoding: 'utf8' }).trim();
const PASSWORD = 'correct-horse-battery';

async function account(name) {
  const client = createClient(status.API_URL, status.ANON_KEY, { auth: { persistSession: false } });
  const email = `md-${name}-${run}@example.com`;
  const { data, error } = await client.auth.signUp({ email, password: PASSWORD, options: { data: { display_name: name } } });
  if (error) throw error;
  const { data: profile } = await client.from('profiles').select('*').eq('id', data.user.id).single();
  return { client, id: data.user.id, email, profile };
}
async function signIn(page, who) {
  await page.goto(BASE + '/', { waitUntil: 'load' });
  await page.getByTestId('switch-mode').click();
  await page.getByTestId('email').fill(who.email);
  await page.getByTestId('password').fill(PASSWORD);
  await page.getByTestId('submit').click();
  await page.getByText('New puzzle').waitFor({ timeout: 30000 });
}
const until = async (fn, ms = 75000) => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 1000))) if (await fn()) return true;
  return false;
};

(async () => {
  const b = await chromium.launch();
  const out = [];
  const watch = (p, label) => p.on('pageerror', (e) => errs.push(`${label}: ${e.message}`));

  // ---- 1. A phone clock running 5 minutes slow.
  {
    const cara = await account('Cara');
    const ctx = await b.newContext({ viewport: { width: 1280, height: 860 } });
    await ctx.addInitScript(() => {
      const skew = -5 * 60e3;
      const RealDate = Date;
      class Skewed extends RealDate {
        constructor(...a) { super(...(a.length ? a : [RealDate.now() + skew])); }
        static now() { return RealDate.now() + skew; }
      }
      globalThis.Date = Skewed;
    });
    const p = await ctx.newPage(); watch(p, 'slow clock');
    await signIn(p, cara);
    await p.waitForTimeout(2000); // first download measures the clock
    await p.getByTestId('choice-easy').click();
    await p.getByTestId('grid').waitFor({ timeout: 20000 });
    const gameId = p.url().split('/game/')[1];
    await p.keyboard.type('ABC', { delay: 100 });
    await p.goto(BASE + '/', { waitUntil: 'load' }); // leaving backs up straight away
    await until(() => sql(`select count(*) from cell_entries where game_id = '${gameId}'`) === '3');
    const row = sql(`select bool_and(scores), round(max(abs(extract(epoch from typed_at - received_at))))
                     from cell_entries where game_id = '${gameId}'`);
    out.push(`clock 5 min slow: letters trusted|seconds off after correction = ${row}`);
    await ctx.close();
  }

  // ---- 2. A group board catches up after a dropped connection.
  {
    const ada = await account('Ada'), bea = await account('Bea');
    await bea.client.rpc('add_friend_by_code', { code: ada.profile.friend_code });
    const { data: grp } = await ada.client.rpc('create_group', { group_name: 'Devices', member_ids: [bea.id] });
    const { data: game, error } = await ada.client.rpc('start_game', { g: grp.id, want_difficulty: 'easy' });
    if (error) throw new Error(error.message);
    const ctx = await b.newContext({ viewport: { width: 1280, height: 860 } });
    const p = await ctx.newPage(); watch(p, 'bea');
    await signIn(p, bea);
    await p.goto(`${BASE}/game/${game.id}`, { waitUntil: 'load' });
    await p.getByTestId('grid').waitFor({ timeout: 20000 });
    await p.waitForTimeout(2000);
    await ctx.setOffline(true);
    await p.waitForTimeout(3000);
    for (const [idx, letter] of [[0, 'X'], [1, 'Y']]) await ada.client.from('game_cells').upsert({ game_id: game.id, idx, letter });
    await ctx.setOffline(false);
    const shows = async () => (await p.getByTestId('cell-0').innerText()).includes('X') && (await p.getByTestId('cell-1').innerText()).includes('Y');
    const caught = await until(shows, 60000);
    out.push(`group board after a dropped connection shows the letters typed meanwhile: ${caught}`);
    await p.screenshot({ path: `${OUT}/md-reconnect.png` });
    await ctx.close();
  }

  // ---- 3. Two tabs on one account.
  {
    const dee = await account('Dee');
    const ctx = await b.newContext({ viewport: { width: 1280, height: 860 } });
    const t1 = await ctx.newPage(); watch(t1, 'tab 1');
    await signIn(t1, dee);
    const t2 = await ctx.newPage(); watch(t2, 'tab 2');
    await t2.goto(BASE + '/', { waitUntil: 'load' });
    await t2.getByText('New puzzle').waitFor({ timeout: 30000 });
    await t1.bringToFront();
    await t1.getByTestId('choice-easy').click();
    await t1.getByTestId('grid').waitFor({ timeout: 20000 });
    const gameId = t1.url().split('/game/')[1];
    await t1.keyboard.type('ABCDEF', { delay: 120 });
    await t2.bringToFront(); // tab 1 hidden: it backs up; tab 2 may try too
    await t2.reload({ waitUntil: 'load' });
    await until(() => sql(`select count(*) from cell_entries where game_id = '${gameId}'`) !== '0');
    await t2.waitForTimeout(5000);
    const n = sql(`select count(*) from cell_entries where game_id = '${gameId}'`);
    out.push(`two tabs: letters on the server = ${n} (typed 6, so no losses or repeats if 6)`);
    await ctx.close();
  }

  console.log(out.join('\n'));
  console.log(errs.length ? 'ERRORS:\n' + errs.join('\n') : 'No page errors');
  await b.close();
})().catch((e) => { console.error('FAILED', e.message.split('\n')[0]); console.log(errs.join('\n')); process.exit(1); });
