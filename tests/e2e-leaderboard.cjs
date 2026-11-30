const { chromium } = require('playwright');
const { execSync } = require('child_process');
const BASE = 'http://localhost:8081', OUT = process.argv[2], DB = 'postgresql://postgres:postgres@127.0.0.1:54322/postgres';
const sql = (q) => execSync(`psql "${DB}" -tA -v ON_ERROR_STOP=1`, { input: q, encoding: 'utf8' }).trim();
const run = Date.now().toString(36);
const EASTSQL = "region_for_tz('America/New_York')";
const errs = [];
const step = (s) => console.log('✓', s);
async function newUser(browser, name, viewport, colorScheme = 'light', timezoneId = 'America/New_York', geo = { latitude: 39.96, longitude: -83.0 }) {
  const ctx = await browser.newContext({ viewport, deviceScaleFactor: 2, colorScheme, timezoneId, ...(geo ? { geolocation: geo, permissions: ['geolocation'] } : {}) });
  (globalThis.__ctxs ||= []).push(ctx);
  const p = await ctx.newPage();
  p.on('pageerror', e => errs.push(`${name} PAGEERROR ${e.message}`));
  p.on('response', r => { if (r.status() >= 400 && r.status() !== 401) errs.push(`${name} HTTP ${r.status()} ${r.url().replace(/\?.*/, '')}`); });
  p.on('dialog', d => d.accept());
  await p.goto(BASE + '/', { waitUntil: 'networkidle' });
  await p.getByTestId('switch-mode').click(); await p.getByTestId('name').fill(`${name} ${run.slice(-3)}`);
  await p.getByTestId('email').fill(`${name.toLowerCase()}-${run}@example.com`);
  await p.getByTestId('password').fill('correct-horse-battery');
  await p.getByTestId('submit').click();
  await p.getByText('New puzzle').waitFor({ timeout: 20000 });
  return p;
}
const vis = (loc) => loc.filter({ visible: true }).first();
(async () => {
  const browser = await chromium.launch();
  const alice = await newUser(browser, 'Alice', { width: 1280, height: 860 });
  const bob = await newUser(browser, 'Bob', { width: 390, height: 844 }, 'dark', 'America/Los_Angeles');
  step('Two users signed up (Bob\'s phone is in dark mode, Pacific time)');
  await bob.waitForTimeout(1500);
  const bobTz = sql(`select time_zone from profiles where display_name = 'Bob ${run.slice(-3)}'`);
  if (bobTz !== 'America/Los_Angeles') throw new Error('Bob time zone not synced: ' + bobTz);
  step('Bob\'s device time zone reached the server: ' + bobTz);

  // Regions come from the device's time zone: Alice is on Eastern, Bob on Pacific
  await alice.goto(BASE + '/me', { waitUntil: 'networkidle' });
  await vis(alice.getByText('Eastern Time (US & Canada)')).waitFor({ timeout: 15000 });
  await bob.goto(BASE + '/region', { waitUntil: 'networkidle' });
  await vis(bob.getByText('Pacific Time (US & Canada)')).waitFor({ timeout: 15000 });
  step('Alice is in Eastern Time and Bob in Pacific Time, from their device time zones');
  await bob.screenshot({ path: `${OUT}/b0-region.png` });
  const carl = await newUser(browser, 'Carl', { width: 390, height: 844 }, 'light', 'Europe/London', null);
  await carl.goto(BASE + '/me', { waitUntil: 'networkidle' });
  await vis(carl.getByText('UK, Ireland & Portugal')).waitFor({ timeout: 15000 });
  step('Carl in London is in the UK region, with no location prompt');

  // Alice solves a puzzle word correctly: read the answer for 1-Across from the database
  await alice.goto(BASE + '/', { waitUntil: 'networkidle' });
  await alice.getByTestId('choice-easy').click();
  await alice.getByTestId('grid').waitFor({ timeout: 20000 });
  const gameId = alice.url().split('/game/')[1];
  const row = sql(`select s.solution, p.size, (select string_agg(i::text, ',' order by i) from unnest(w.cells) i)
    from games g join puzzle_solutions s on s.puzzle_id = g.puzzle_id join puzzles p on p.id = g.puzzle_id
    join puzzle_words w on w.puzzle_id = g.puzzle_id and w.dir = 'across'
    where g.id = '${gameId}' order by w.number limit 1`);
  const [solution, , cellList] = row.split('|');
  const cells = cellList.split(',').map(Number);
  const word = cells.map(i => solution[i]).join('');
  const expected = sql(`select word_points(cardinality(w.cells), w.zipf, w.abbreviation, w.clue_difficulty) from games g join puzzle_words w on w.puzzle_id = g.puzzle_id and w.dir='across' where g.id='${gameId}' order by w.number limit 1`);
  await alice.getByTestId(`cell-${cells[0]}`).click();
  for (let i = 0; i < 2 && !/^\d+A/.test(await alice.getByTestId('clue-bar').textContent()); i++) {
    await alice.getByTestId(`cell-${cells[0]}`).click(); // tapping again switches across/down
  }
  await alice.keyboard.type(word, { delay: 80 });
  await alice.waitForTimeout(1500);
  const leaked = await alice.evaluate(() => /\+\d+ pts|Solved/.test(document.body.innerText));
  if (leaked) throw new Error('points or "Solved" shown before the puzzle was finished');
  step(`Alice typed ${word}: no points shown while solving`);
  // Finish by revealing the rest: her word keeps its points, revealed ones score nothing.
  await alice.getByTestId('help').click();
  await alice.getByTestId('help-reveal-puzzle').click();
  await alice.getByTestId('game-points').filter({ hasText: `You earned ${expected} point` }).waitFor({ timeout: 15000 });
  step(`Finished: "${await alice.getByTestId('game-points').textContent()}"`);
  await alice.screenshot({ path: `${OUT}/b1-points.png` });

  // Leaderboard: Alice appears on Global and Eastern, not Pacific
  await alice.goto(BASE + '/leaders', { waitUntil: 'networkidle' });
  await alice.getByTestId('my-row').getByText(expected, { exact: true }).last().waitFor({ timeout: 10000 });
  step('Alice is on the global board with her points');
  await vis(alice.getByText(/Resets Saturday at midnight Eastern time/)).waitFor();
  step('Leaderboard says the week resets at midnight Eastern time');
  await vis(alice.getByText('Eastern', { exact: true })).click();
  await alice.getByTestId('my-row').waitFor({ timeout: 10000 });
  step('Alice is on the Eastern board');
  await bob.goto(BASE + '/leaders', { waitUntil: 'networkidle' });
  await vis(bob.getByText('Pacific', { exact: true })).click();
  await bob.waitForTimeout(800);
  if (await bob.getByText(`Alice ${run.slice(-3)}`).filter({ visible: true }).count()) throw new Error('Alice should not be on the Pacific board');
  step('Bob\'s Pacific board doesn\'t include Alice');
  await bob.screenshot({ path: `${OUT}/b2-leaders-dark.png` });

  // Prize: pretend Alice won Eastern last week, run the prize job
  sql(`delete from prize_passes where region = ${EASTSQL} and week = week_of(now(), 'America/New_York') - 7;
       insert into score_events (user_id, game_id, puzzle_id, dir, number, points, week, region)
       select g.started_by, g.id, g.puzzle_id, 'x', 999, 100000, week_of(now(), 'America/New_York') - 7, ${EASTSQL} from games g where g.id = '${gameId}';
       select award_weekly_prizes();`);
  await alice.reload({ waitUntil: 'networkidle' });
  await alice.getByText('You won the Eastern Time (US & Canada) region last week!').waitFor({ timeout: 10000 });
  step('Prize banner shows for Alice');
  await alice.screenshot({ path: `${OUT}/b3-prize.png` });
  await alice.goto(BASE + '/', { waitUntil: 'networkidle' });
  await vis(alice.getByText(/Unlimited puzzles until .* \(weekly prize\)/)).waitFor();
  step('Alice\'s plan shows unlimited until next week');
  sql(`delete from score_events where dir = 'x' and number = 999; delete from prize_passes where region = ${EASTSQL} and week = week_of(now(), 'America/New_York') - 7;`);

  // Appearance: Alice switches to dark in Me
  await alice.goto(BASE + '/me', { waitUntil: 'networkidle' });
  await vis(alice.getByText('Dark', { exact: true })).click();
  await alice.waitForTimeout(400);
  await alice.screenshot({ path: `${OUT}/b4-me-dark.png` });
  await alice.reload({ waitUntil: 'networkidle' });
  await alice.waitForTimeout(800);
  await alice.screenshot({ path: `${OUT}/b5-me-dark-reload.png` });
  step('Alice switched to dark mode (screenshots before/after reload)');

  console.log(errs.length ? 'ERRORS:\n' + errs.join('\n') : 'No page errors');
  await browser.close();
})().catch(async e => { try { for (const [i, c] of (globalThis.__ctxs || []).entries()) for (const pg of c.pages()) await pg.screenshot({ path: OUT + '/fail-' + i + '.png' }); } catch {} console.error('FAILED:', e.message.split('\n')[0]); console.log(errs.join('\n')); process.exit(1); });
