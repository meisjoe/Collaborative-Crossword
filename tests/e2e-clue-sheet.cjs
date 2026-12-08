// Phones: tapping the clue opens every clue on a sheet. It opens on the
// current direction, finished answers are ticked, and tapping one jumps to it.
//   node tests/e2e-clue-sheet.cjs <screenshot folder>
const { chromium } = require('playwright');
const { execSync } = require('child_process');
const { createClient } = require('@supabase/supabase-js');
const BASE = process.env.BASE || 'http://localhost:8081', OUT = process.argv[2] || '.';
const run = Date.now().toString(36);
const status = JSON.parse(execSync('npx supabase status -o json', { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }));
const sql = (q) => execSync(`psql "${status.DB_URL}" -tA -v ON_ERROR_STOP=1`, { input: q, encoding: 'utf8' }).trim();
const errs = [];

(async () => {
  const mk = async (n) => {
    const c = createClient(status.API_URL, status.ANON_KEY, { auth: { persistSession: false } });
    const email = `${n}-${run}@example.com`;
    const { data } = await c.auth.signUp({ email, password: 'correct-horse-battery', options: { data: { display_name: n } } });
    return { c, id: data.user.id, email };
  };
  const me = await mk('sam'), friend = await mk('rae');
  const { data: prof } = await me.c.from('profiles').select('friend_code').eq('id', me.id).single();
  await friend.c.rpc('add_friend_by_code', { code: prof.friend_code });
  const { data: grp } = await me.c.rpc('create_group', { group_name: 'Sheets', member_ids: [friend.id] });
  const { data: game } = await me.c.rpc('start_game', { g: grp.id, want_size: 15, want_difficulty: 'easy' });
  const sol = sql(`select solution from puzzle_solutions where puzzle_id = '${game.puzzle_id}'`);
  const w = JSON.parse(sql(`select json_build_object('cells', cells) from puzzle_words where puzzle_id = '${game.puzzle_id}' and dir = 'across' order by number limit 1`));
  const idx = w.cells[0];
  const wrongLetter = sol[idx] === 'Q' ? 'Z' : 'Q';

  const b = await chromium.launch();
  const open = async (u, phone) => {
    const p = await (await b.newContext(phone ? { ...require('playwright').devices['iPhone 13'] } : { viewport: { width: 1280, height: 860 }, deviceScaleFactor: 1 })).newPage();
    p.on('pageerror', (e) => errs.push(e.message));
    p.on('dialog', (d) => d.accept());
    await p.goto(BASE + '/', { waitUntil: 'load' });
    await p.getByTestId('email').fill(u.email); await p.getByTestId('password').fill('correct-horse-battery'); await p.getByTestId('submit').click();
    await p.getByTestId('choice-easy').waitFor({ timeout: 30000 });
    await p.goto(`${BASE}/game/${game.id}`, { waitUntil: 'load' });
    await p.getByTestId('grid').filter({ visible: true }).first().waitFor({ timeout: 20000 });
    await p.waitForTimeout(1500);
    return p;
  };
  // Fill the first across answer so the sheet shows it finished.
  for (const i of w.cells) sql(`insert into game_cells (game_id, idx, letter, filled_by) values ('${game.id}', ${i}, '${sol[i]}', '${me.id}')`);
  const p = await open(me, true);
  await p.getByTestId('all-clues-hint').waitFor();
  await p.getByTestId('clue-bar-button').click();
  await p.getByTestId('clue-sheet').waitFor();
  const first = await p.getByTestId(/^sheet-clue-across-/).first().getAttribute('aria-label');
  if (!first.includes('filled in')) throw new Error('first across not ticked: ' + first);
  console.log('sheet open on Across; finished answer ticked');
  await p.screenshot({ path: `${OUT}/clue-sheet-across.png` });
  await p.getByTestId('clue-sheet-down').click();
  const target = p.getByTestId(/^sheet-clue-down-/).nth(2);
  const tid = await target.getAttribute('data-testid');
  const num = tid.split('-').pop();
  await target.click();
  await p.getByTestId('clue-sheet').waitFor({ state: 'detached' });
  const bar = await p.getByTestId('clue-bar').innerText();
  if (!bar.startsWith(`${num}D`)) throw new Error(`expected ${num}D, got ${bar}`);
  console.log(`picked ${num} Down: clue bar now "${bar.split('\n')[0]}"`);
  await p.getByTestId('clue-bar-button').click();
  await p.getByTestId('clue-sheet-close').click();
  await p.getByTestId('clue-sheet').waitFor({ state: 'detached' });
  console.log('close button works');
  console.log(errs.length ? 'ERRORS:\n' + errs.join('\n') : 'No page errors');
  await b.close();
})().catch((e) => { console.error('FAILED', e.message.split('\n')[0]); console.log(errs.join('\n')); process.exit(1); });
