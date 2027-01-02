// Letter Set in the browser: the game tiles on the Play tab, today's letters
// solo (tiles, keyboard, wrong words, delete, finishing), and a group game
// with another player's finds in their color, arriving live.
//   node tests/e2e-letters.cjs <screenshot folder>
const { chromium, devices } = require('playwright');
const { execSync } = require('child_process');
const { createClient } = require('@supabase/supabase-js');
const BASE = process.env.BASE || 'http://localhost:8081', OUT = process.argv[2] || '.';
const run = Date.now().toString(36);
const status = JSON.parse(execSync('npx supabase status -o json', { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }));
const sql = (q) => execSync(`psql "${status.DB_URL}" -tA -v ON_ERROR_STOP=1`, { input: q, encoding: 'utf8' }).trim();
const errs = [];
const vis = (l) => l.filter({ visible: true }).first();
const answers = (gameId) => sql(`select array_to_string(a.words, ',') from letter_games g join letter_answers a on a.puzzle_id = g.puzzle_id where g.id = '${gameId}'`).split(',');

async function user(name) {
  const c = createClient(status.API_URL, status.ANON_KEY, { auth: { persistSession: false } });
  const email = `letters-${name.toLowerCase()}-${run}@example.com`;
  const { data } = await c.auth.signUp({ email, password: 'correct-horse-battery', options: { data: { display_name: name } } });
  return { c, id: data.user.id, email };
}

(async () => {
  const ana = await user('Ana'), sam = await user('Sam');
  const { data: g } = await ana.c.rpc('create_group', { group_name: `Puzzle pals ${run}` });
  sql(`insert into group_members (group_id, user_id) values ('${g.id}', '${sam.id}')`);
  await sam.c.rpc('set_my_color', { g: g.id, new_color: '#8e3fbf' });
  await ana.c.rpc('set_my_color', { g: g.id, new_color: '#2e9e6b' });

  const b = await chromium.launch();
  const { defaultBrowserType, ...iphone } = devices['iPhone 13'];
  const p = await (await b.newContext(iphone)).newPage();
  p.on('pageerror', (e) => errs.push(e.message));
  await p.goto(BASE + '/', { waitUntil: 'load' });
  await p.getByTestId('email').fill(ana.email); await p.getByTestId('password').fill('correct-horse-battery'); await p.getByTestId('submit').click();
  await p.waitForTimeout(2500);

  // Play tab: pick Letter Set.
  await p.goto(BASE + '/', { waitUntil: 'load' });
  await vis(p.getByTestId('game-tile-letters')).click();
  await vis(p.getByTestId('letters-today')).waitFor({ timeout: 15000 });
  await p.waitForTimeout(800);
  await p.screenshot({ path: `${OUT}/letters-play-tab.png` });
  console.log('✓ Play tab shows the Letter Set page');

  // Today's letters, solo.
  await vis(p.getByTestId('letters-today')).click();
  await p.waitForURL(/\/letters\//, { timeout: 10000 });
  const solo = p.url().split('/letters/')[1];
  const words = answers(solo);
  await vis(p.getByTestId('letters-enter')).waitFor({ timeout: 15000 });
  // Tap tiles for the first word.
  for (const c of words[0]) await vis(p.getByTestId(`letters-tile-${c}`)).click();
  if ((await vis(p.getByTestId('letters-word')).innerText()).trim() !== words[0]) throw new Error('tiles did not build the word');
  await vis(p.getByTestId('letters-enter')).click();
  await vis(p.getByTestId(`letters-found-${words[0]}`)).waitFor({ timeout: 8000 });
  console.log(`✓ tapped tiles to find ${words[0]}: ${await vis(p.getByTestId('letters-toast')).innerText()}`);
  // Keyboard for the second.
  await p.keyboard.type(words[1].toLowerCase()); await p.keyboard.press('Enter');
  await vis(p.getByTestId(`letters-found-${words[1]}`)).waitFor({ timeout: 8000 });
  console.log(`✓ typed ${words[1]} on the keyboard`);
  // Already found, not a word, delete.
  await p.keyboard.type(words[0].toLowerCase()); await p.keyboard.press('Enter');
  await p.waitForTimeout(600);
  console.log(`✓ again: "${await vis(p.getByTestId('letters-toast')).innerText()}"`);
  const letters = sql(`select p.letters from letter_games g join letter_puzzles p on p.id = g.puzzle_id where g.id = '${solo}'`);
  const bonusWords = sql(`select array_to_string(a.bonus, ',') from letter_games g join letter_answers a on a.puzzle_id = g.puzzle_id where g.id = '${solo}'`).split(',');
  const perms = (s) => (s.length <= 1 ? [s] : [...s].flatMap((c, i) => perms(s.slice(0, i) + s.slice(i + 1)).map((r) => c + r)));
  const junk = perms(letters.slice(0, 5)).find((w) => !words.includes(w) && !bonusWords.includes(w));
  await p.keyboard.type(junk.toLowerCase()); await p.keyboard.press('Enter');
  await p.waitForTimeout(600);
  console.log(`✓ nonsense: "${await vis(p.getByTestId('letters-toast')).innerText()}"`);
  await vis(p.getByTestId(`letters-tile-${letters[0]}`)).click();
  await vis(p.getByTestId(`letters-tile-${letters[0]}`)).click({ force: true });
  await p.keyboard.type(letters[0].toLowerCase());
  if ((await vis(p.getByTestId('letters-word')).innerText()).trim() !== letters[0]) throw new Error('a used tile added its letter again');
  if ((await vis(p.getByTestId(`letters-tile-${letters[0]}`)).getAttribute('aria-disabled')) !== 'true') throw new Error('used tile not disabled');
  await vis(p.getByTestId('letters-word')).locator('xpath=../..').screenshot({ path: `${OUT}/letters-used-tile.png` });
  await vis(p.getByTestId('letters-delete')).click();
  if ((await vis(p.getByTestId(`letters-tile-${letters[0]}`)).getAttribute('aria-disabled')) === 'true') throw new Error('deleting did not free the tile');
  console.log('✓ a used tile greys out, can\'t be used again, and comes back after delete');
  await p.keyboard.type(letters.slice(0, 3));
  await vis(p.getByTestId('letters-delete')).click();
  if ((await vis(p.getByTestId('letters-word')).innerText()).trim() !== letters.slice(0, 2)) throw new Error('delete did not remove a letter');
  console.log('✓ delete removes a letter');
  for (let i = 0; i < 2; i++) await vis(p.getByTestId('letters-delete')).click();

  // Finish it: all but the last word through the API, the last one here.
  for (const w of words.slice(2, -1)) await ana.c.rpc('letter_submit', { gm: solo, w });
  await p.reload({ waitUntil: 'load' });
  await vis(p.getByTestId('letters-enter')).waitFor({ timeout: 15000 });
  await p.keyboard.type(words.at(-1).toLowerCase()); await p.keyboard.press('Enter');
  await vis(p.getByTestId('letters-done')).waitFor({ timeout: 8000 });
  console.log(`✓ finishing: "${(await vis(p.getByTestId('letters-done')).innerText()).replace(/\s+/g, ' ')}"`);
  await p.screenshot({ path: `${OUT}/letters-solved.png` });
  // Finding 10+ words today starts the streak.
  await p.goto(BASE + '/', { waitUntil: 'load' });
  await vis(p.getByTestId('letters-streak')).waitFor({ timeout: 15000 });
  const streak = await vis(p.getByTestId('letters-streak')).innerText();
  if (!/1-day streak/.test(streak)) throw new Error(`streak: ${streak}`);
  console.log(`✓ streak on the Play tab: "${streak.replace(/\s+/g, ' ')}"`);
  await p.screenshot({ path: `${OUT}/letters-play-streak.png` });

  // A group game: Sam has found two words already.
  const { data: gg } = await sam.c.rpc('start_letter_game', { g: g.id, daily: true });
  const gw = answers(gg.id);
  for (const w of gw.slice(0, 2)) await sam.c.rpc('letter_submit', { gm: gg.id, w });
  await p.goto(`${BASE}/group/${g.id}`, { waitUntil: 'load' });
  await vis(p.getByTestId('group-game-letters')).click();
  await vis(p.getByTestId('letters-group-today')).waitFor({ timeout: 15000 });
  await p.waitForTimeout(800);
  await p.screenshot({ path: `${OUT}/letters-group-page.png` });
  await vis(p.getByTestId('letters-group-today')).click();
  await p.waitForURL(new RegExp(`/letters/${gg.id}`), { timeout: 10000 });
  await vis(p.getByTestId(`letters-found-${gw[0]}`)).waitFor({ timeout: 15000 });
  const border = await vis(p.getByTestId(`letters-found-${gw[0]}`)).evaluate((e) => getComputedStyle(e).borderTopColor);
  if (border !== 'rgb(142, 63, 191)') throw new Error(`Sam's find outline: ${border}`);
  console.log(`✓ group game shows Sam's finds outlined in his color`);
  // Ana finds some; Sam finds one more while Ana watches.
  for (const w of gw.slice(2, 6)) { await p.keyboard.type(w.toLowerCase()); await p.keyboard.press('Enter'); await vis(p.getByTestId(`letters-found-${w}`)).waitFor({ timeout: 8000 }); }
  // The last 4-letter word (A to Z) goes in the last slot, with blanks before it.
  const fours = gw.filter((w) => w.length === 4).sort();
  const last = fours.at(-1);
  if (!gw.slice(0, 6).includes(last)) {
    await p.keyboard.type(last.toLowerCase()); await p.keyboard.press('Enter');
    await vis(p.getByTestId(`letters-found-${last}`)).waitFor({ timeout: 8000 });
  }
  const row = await vis(p.getByTestId('letters-len-4')).evaluate((el) =>
    [...el.lastElementChild.children].map((c) => { const id = c.getAttribute('data-testid') || ''; return id.startsWith('letters-found-') ? id.slice(14) : '_'; }));
  const want = fours.map((w) => (row.includes(w) ? w : '_'));
  if (row.join() !== want.join()) throw new Error(`4-letter row ${row} != ${want}`);
  console.log(`✓ 4-letter words in A-to-Z slots: ${row.join(' ')}`);
  // Stuck: tap a blank for its first letter.
  const blank = vis(p.locator('[data-testid^="letters-blank-"]'));
  const blankId = await blank.getAttribute('data-testid');
  const [, bl, bi] = blankId.match(/letters-blank-(\d+)-(\d+)/);
  await blank.click();
  await vis(p.getByTestId(`letters-first-${bl}-${bi}`)).waitFor({ timeout: 8000 });
  const shown = (await vis(p.getByTestId(`letters-first-${bl}-${bi}`)).innerText()).trim().toUpperCase();
  const expect = gw.filter((w) => w.length === Number(bl)).sort()[Number(bi)][0];
  if (shown !== expect) throw new Error(`hint showed ${shown}, expected ${expect}`);
  console.log(`✓ tapping a blank shows its first letter (${shown})`);
  // Tap again: the second letter.
  await vis(p.getByTestId(blankId)).click();
  const want2 = gw.filter((w) => w.length === Number(bl)).sort()[Number(bi)].slice(0, 2);
  await p.waitForFunction(([id, w]) => document.querySelector(`[data-testid="${id}"]`)?.innerText.replace(/[^a-z]/gi, '').toUpperCase() === w, [blankId, want2], { timeout: 8000 });
  console.log(`✓ tapping again shows the next letter (${want2})`);
  await sam.c.rpc('letter_submit', { gm: gg.id, w: gw[6] });
  await vis(p.getByTestId(`letters-found-${gw[6]}`)).waitFor({ timeout: 15000 });
  console.log(`✓ Sam's new find (${gw[6]}) appeared live`);
  await p.keyboard.type(gw[7].slice(0, 2));
  await p.waitForTimeout(2600); // let the toast clear so the live line shows
  await p.screenshot({ path: `${OUT}/letters-group-game.png` });

  console.log(errs.length ? 'ERRORS:\n' + errs.join('\n') : 'No page errors');
  await b.close();
  if (errs.length) throw new Error('page errors');
})().catch((e) => { console.error('FAILED', e.message.split('\n')[0]); process.exitCode = 1; })
  .finally(() => process.exit(process.exitCode ?? 0));
