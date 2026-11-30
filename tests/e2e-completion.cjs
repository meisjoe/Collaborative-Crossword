// Finishing a puzzle: the "Solved!" card pops up over the finished grid with
// confetti; it can be put away to look at the grid, and brought back.
//   node tests/e2e-completion.cjs <screenshot folder>
const { chromium } = require('playwright');
const { execSync } = require('child_process');
const { createClient } = require('@supabase/supabase-js');
const BASE = process.env.BASE || 'http://localhost:8081', OUT = process.argv[2] || '.';
const run = Date.now().toString(36);
const status = JSON.parse(execSync('npx supabase status -o json', { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }));
const sql = (q) => execSync(`psql "${status.DB_URL}" -tA -v ON_ERROR_STOP=1`, { input: q, encoding: 'utf8' }).trim();
const errs = [];
const step = (s) => console.log('✓', s);

(async () => {
  const mk = async (n) => {
    const c = createClient(status.API_URL, status.ANON_KEY, { auth: { persistSession: false } });
    const email = `${n}-${run}@example.com`;
    const { data } = await c.auth.signUp({ email, password: 'correct-horse-battery', options: { data: { display_name: n } } });
    return { c, id: data.user.id, email };
  };
  const me = await mk('fin'), friend = await mk('ned');
  const { data: prof } = await me.c.from('profiles').select('friend_code').eq('id', me.id).single();
  await friend.c.rpc('add_friend_by_code', { code: prof.friend_code });
  const { data: grp } = await me.c.rpc('create_group', { group_name: 'Finishers', member_ids: [friend.id] });
  const { data: game } = await me.c.rpc('start_game', { g: grp.id, want_size: 15, want_difficulty: 'easy' });
  const sol = sql(`select solution from puzzle_solutions where puzzle_id = '${game.puzzle_id}'`);
  const open = [...sol].map((ch, i) => (ch === '#' ? null : i)).filter((i) => i !== null);
  const last = open[0];
  // The friend fills everything but the first square.
  const { error } = await friend.c.from('game_cells').upsert(open.slice(1).map((i) => ({ game_id: game.id, idx: i, letter: sol[i] })));
  if (error) throw error;

  const b = await chromium.launch();
  for (const [label, viewport] of [['phone', { width: 390, height: 844 }], ['desktop', { width: 1280, height: 860 }]]) {
    const p = await (await b.newContext({ viewport, deviceScaleFactor: 2 })).newPage();
    p.on('pageerror', (e) => errs.push(e.message));
    await p.goto(BASE + '/', { waitUntil: 'load' });
    await p.getByTestId('email').fill(me.email); await p.getByTestId('password').fill('correct-horse-battery'); await p.getByTestId('submit').click();
    await p.getByTestId('choice-easy').waitFor({ timeout: 30000 });
    await p.goto(`${BASE}/game/${game.id}`, { waitUntil: 'load' });
    await p.getByTestId('grid').filter({ visible: true }).first().waitFor({ timeout: 20000 });
    await p.waitForTimeout(1500);
    if (label === 'phone') {
      // Type the last letter: the card pops in with confetti.
      await p.getByTestId(`cell-${last}`).click();
      await p.keyboard.type(sol[last]);
      await p.getByTestId('completion').waitFor({ timeout: 15000 });
      step(`phone: finishing shows the card, confetti: ${await p.getByTestId('confetti').count() > 0}`);
      await p.waitForTimeout(700);
      await p.screenshot({ path: `${OUT}/completion-${label}-confetti.png` });
      await p.waitForTimeout(2500);
    } else {
      await p.getByTestId('completion').waitFor({ timeout: 15000 });
      step(`desktop: opening a finished puzzle shows the card, confetti: ${await p.getByTestId('confetti').count() > 0}`);
    }
    await p.getByTestId('game-points').waitFor({ timeout: 15000 });
    step(`${label}: "${(await p.getByTestId('completion').innerText()).replace(/\n+/g, ' | ')}"`);
    await p.screenshot({ path: `${OUT}/completion-${label}.png` });
    await p.getByTestId('hide-completion').click();
    await p.getByTestId('solved-banner').waitFor();
    step(`${label}: put away -> finished grid with "${(await p.getByTestId('solved-banner').innerText()).replace(/\n+/g, ' ')}"`);
    await p.screenshot({ path: `${OUT}/completion-${label}-hidden.png` });
    await p.getByTestId('solved-banner').click();
    await p.getByTestId('completion').waitFor();
    step(`${label}: brought back`);
    // Back works even when the puzzle was opened directly (nothing to go back to).
    await p.getByTestId('solved-back').click();
    await p.waitForURL(/\/group\//, { timeout: 10000 });
    step(`${label}: Back → ${p.url().replace(BASE, '').replace(/[0-9a-f-]{36}/, '<id>')}`);
  }
  console.log(errs.length ? 'ERRORS:\n' + errs.join('\n') : 'No page errors');
  await b.close();
})().catch((e) => { console.error('FAILED', e.message.split('\n')[0]); console.log(errs.join('\n')); process.exit(1); });
