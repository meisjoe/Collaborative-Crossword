// The themed Sunday puzzle: the Play tab card, solo play with starred theme
// clues, the theme reveal on the Solved! card, and playing with a group.
//   node tests/e2e-weekly.cjs <screenshot folder>
const { chromium, devices } = require('playwright');
const { execSync } = require('child_process');
const { createClient } = require('@supabase/supabase-js');
const BASE = process.env.BASE || 'http://localhost:8081', OUT = process.argv[2] || '.';
const run = Date.now().toString(36);
const status = JSON.parse(execSync('npx supabase status -o json', { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }));
const sql = (q) => execSync(`psql "${status.DB_URL}" -tA -v ON_ERROR_STOP=1`, { input: q, encoding: 'utf8' }).trim();
const errs = [];
const vis = (l) => l.filter({ visible: true }).first();
let copy = null;

async function user(name) {
  const c = createClient(status.API_URL, status.ANON_KEY, { auth: { persistSession: false } });
  const email = `weekly-${name}-${run}@example.com`;
  const { data } = await c.auth.signUp({ email, password: 'correct-horse-battery', options: { data: { display_name: `${name[0].toUpperCase()}${name.slice(1)}` } } });
  return { c, id: data.user.id, email };
}

(async () => {
  const ana = await user('ana'), ben = await user('ben');
  sql(`update profiles set time_zone = 'UTC' where id in ('${ana.id}', '${ben.id}')`);
  const week = sql(`select week_of((now() at time zone 'UTC')::date)`);
  let pz = sql(`select id from puzzles where weekly_on = '${week}'`);
  if (!pz) {
    // Borrow the New Year puzzle for this week (removed at the end).
    pz = sql(`with src as (select * from puzzles where weekly_on = '2026-12-27'),
      p as (insert into puzzles (title, author, size, difficulty, grid, clues, published, weekly_on, theme, theme_note)
            select title, author, size, difficulty, grid, clues, false, '${week}', theme, theme_note from src returning id),
      s as (insert into puzzle_solutions select p.id, ps.solution from p, src join puzzle_solutions ps on ps.puzzle_id = src.id)
      select id from p`);
    sql(`insert into puzzle_words (puzzle_id, dir, number, cells, zipf, abbreviation, clue_difficulty, alt_clues)
         select '${pz}', dir, number, cells, zipf, abbreviation, clue_difficulty, alt_clues from puzzle_words where puzzle_id = (select id from puzzles where weekly_on = '2026-12-27')`);
    copy = pz;
  }
  const { data: group } = await ana.c.rpc('create_group', { group_name: `Sunday crew ${run}` });
  sql(`insert into group_members (group_id, user_id) values ('${group.id}', '${ben.id}')`);
  const title = sql(`select title from puzzles where id = '${pz}'`);

  const b = await chromium.launch();
  const { defaultBrowserType, ...iphone } = devices['iPhone 13'];
  const p = await (await b.newContext(iphone)).newPage();
  p.on('pageerror', (e) => errs.push(e.message));
  await p.goto(BASE + '/', { waitUntil: 'load' });
  await p.getByTestId('email').fill(ana.email); await p.getByTestId('password').fill('correct-horse-battery'); await p.getByTestId('submit').click();
  await vis(p.getByTestId('weekly-title')).waitFor({ timeout: 20000 });
  const shown = await vis(p.getByTestId('weekly-title')).innerText();
  if (shown !== title) throw new Error(`card shows "${shown}", expected "${title}"`);
  console.log(`✓ Play tab: Sunday puzzle "${shown}" · ${await vis(p.getByTestId('weekly-status')).innerText()}`);
  await p.screenshot({ path: `${OUT}/weekly-card.png` });

  await vis(p.getByTestId('weekly-play')).click();
  await p.waitForURL(/\/game\//, { timeout: 15000 });
  const gameId = p.url().split('/game/')[1].split('?')[0];
  if (sql(`select paid_with || ' ' || weekly from games where id = '${gameId}'`) !== `weekly ${week}`) throw new Error('not a weekly game');
  // Go to a theme answer: its clue is starred.
  const clues = JSON.parse(sql(`select clues from puzzles where id = '${pz}'`));
  const theme = clues.across.find((c) => c.theme);
  const n = Number(sql(`select size from puzzles where id = '${pz}'`));
  const [r, c] = theme.cells[0];
  await vis(p.getByTestId(`cell-${r * n + c}`)).click();
  await p.waitForTimeout(400);
  await p.getByText(`★ ${theme.clue}`).first().waitFor({ timeout: 5000 });
  console.log(`✓ theme clue is starred: "★ ${theme.clue}"`);
  await p.screenshot({ path: `${OUT}/weekly-starred.png` });

  // Finish it and see the theme reveal.
  const sol = sql(`select solution from puzzle_solutions where puzzle_id = '${pz}'`);
  const rows = [...sol].map((ch, i) => (ch === '#' ? null : { game_id: gameId, idx: i, letter: ch })).filter(Boolean);
  for (let k = 0; k < rows.length; k += 40) {
    const { error } = await ana.c.from('game_cells').upsert(rows.slice(k, k + 40));
    if (error) throw new Error(error.message);
  }
  const finished = sql(`select completed_at is not null from games where id = '${gameId}'`);
  if (finished !== 't') throw new Error(`game not finished after filling (${sql(`select count(*) from game_cells where game_id = '${gameId}'`)} of ${rows.length} squares)`);
  await p.reload({ waitUntil: 'load' });
  await vis(p.getByTestId('theme-reveal')).waitFor({ timeout: 20000 });
  console.log(`✓ Solved! card reveals: "${(await vis(p.getByTestId('theme-reveal')).innerText()).replace(/\n/g, ' — ')}"`);
  await p.screenshot({ path: `${OUT}/weekly-solved.png` });

  // Back on the Play tab: solved, and start the group game.
  await p.goto(BASE + '/', { waitUntil: 'load' });
  await vis(p.getByTestId('weekly-status')).waitFor({ timeout: 15000 });
  const st = await vis(p.getByTestId('weekly-status')).innerText();
  if (!/^Solved in/.test(st)) throw new Error(`status after solving: ${st}`);
  console.log(`✓ card now says "${st}"`);
  await vis(p.getByTestId('weekly-group')).click();
  await vis(p.getByTestId(`weekly-pick-${group.id}`)).click();
  await p.waitForURL(/\/game\//, { timeout: 15000 });
  const groupGame = p.url().split('/game/')[1].split('?')[0];
  if (sql(`select group_id from games where id = '${groupGame}'`) !== group.id) throw new Error('group game not in the group');
  const benGame = (await ben.c.rpc('start_weekly', { g: group.id })).data;
  if (benGame.id !== groupGame) throw new Error('Ben got a different game');
  console.log('✓ "Play with a group" starts one shared game for the group');

  console.log(errs.length ? 'ERRORS:\n' + errs.join('\n') : 'No page errors');
  await b.close();
  if (errs.length) throw new Error('page errors');
})().catch((e) => { console.error('FAILED', e.message.split('\n')[0]); console.log(errs.join('\n')); process.exitCode = 1; })
  .finally(() => {
    if (copy) sql(`delete from games where puzzle_id = '${copy}'; delete from puzzles where id = '${copy}'`);
    process.exit(process.exitCode ?? 0); // the Supabase clients would keep Node running
  });
