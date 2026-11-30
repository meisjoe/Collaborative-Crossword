// Browser test: when a group has seen every puzzle at a size and level, they
// can ask for a fresh one; everyone sees it being made, then it can be played.
//   node scripts/puzzle-worker.mjs &                    (the worker must be running)
//   node tests/e2e-make-puzzle.cjs <screenshot folder>  (app on http://localhost:8081)
const { chromium } = require('playwright');
const { execSync } = require('child_process');
const BASE = 'http://localhost:8081', OUT = process.argv[2] || '.';
const DB = 'postgresql://postgres:postgres@127.0.0.1:54322/postgres';
const sql = (q) => execSync(`psql "${DB}" -qtA -v ON_ERROR_STOP=1`, { input: q, encoding: 'utf8' }).trim();
const run = Date.now().toString(36).slice(-4);
const errs = [];
const step = (s) => console.log('✓', s);
const vis = (loc) => loc.filter({ visible: true }).first();

async function newUser(browser, name, viewport) {
  const ctx = await browser.newContext({ viewport, deviceScaleFactor: 2 });
  const p = await ctx.newPage();
  p.on('pageerror', (e) => errs.push(`${name} ${e.message}`));
  await p.goto(BASE + '/', { waitUntil: 'networkidle' });
  await p.getByTestId('switch-mode').click(); await p.getByTestId('name').fill(`${name} ${run}`);
  await p.getByTestId('email').fill(`${name.toLowerCase()}-make-${run}-${Date.now()}@example.com`);
  await p.getByTestId('password').fill('correct-horse-battery');
  await p.getByTestId('submit').click();
  await p.getByText('New puzzle').waitFor({ timeout: 20000 });
  return p;
}

// Pretend the library has no Easy puzzles left (put back afterwards).
const hidden = sql(
  `update puzzles set published = false where published and size = 15 and difficulty_level(coalesce(difficulty_score, 5)) = 'easy' returning id`,
).split('\n').filter(Boolean);
const restore = () => hidden.length && sql(`update puzzles set published = true where id in (${hidden.map((h) => `'${h}'`).join(',')})`);

(async () => {
  const browser = await chromium.launch();
  const alice = await newUser(browser, 'Alice', { width: 1280, height: 860 });
  const bob = await newUser(browser, 'Bob', { width: 390, height: 844 });
  await alice.goto(BASE + '/new-group', { waitUntil: 'networkidle' });
  await alice.getByTestId('group-name').fill(`Makers ${run}`);
  await alice.getByTestId('create-group').click();
  await vis(alice.getByTestId('group-settings')).click(); // invite link lives in group settings now
  await vis(alice.getByTestId('share-invite')).click();
  const invite = await vis(alice.getByText(/\/join\/[A-Z0-9]{10}/)).textContent();
  await bob.goto(invite, { waitUntil: 'networkidle' });
  await vis(bob.getByText('Puzzles', { exact: true })).click();
  await alice.goto(alice.url().replace(/\/settings$/, ''), { waitUntil: 'networkidle' });

  await vis(bob.getByTestId('make-easy')).waitFor({ timeout: 15000 });
  await vis(alice.getByTestId('make-easy')).waitFor({ timeout: 15000 });
  step('No Easy puzzles left: both see "Make a new one"');
  await bob.screenshot({ path: `${OUT}/make-bob-offer.png` });

  await vis(bob.getByTestId('make-easy')).click();
  await vis(bob.getByTestId('making-easy')).waitFor({ timeout: 10000 });
  await vis(alice.getByTestId('making-easy')).waitFor({ timeout: 10000 });
  step('Bob asked for one; both see "Making your puzzle…"');
  await alice.screenshot({ path: `${OUT}/make-alice-making.png` });

  const t0 = Date.now();
  await vis(alice.getByTestId('score-easy')).waitFor({ timeout: 300000 }); // a 15x15 takes a minute or two
  await vis(bob.getByTestId('score-easy')).waitFor({ timeout: 30000 });
  const score = await vis(alice.getByTestId('score-easy')).textContent();
  step(`The new puzzle appeared for both after ${Math.round((Date.now() - t0) / 1000)}s (difficulty ${score}/10)`);
  await bob.screenshot({ path: `${OUT}/make-bob-ready.png` });

  await vis(alice.getByTestId('choice-easy')).click();
  await alice.getByTestId('grid').filter({ visible: true }).first().waitFor({ timeout: 20000 });
  const size = sql(`select p.size from games g join puzzles p on p.id = g.puzzle_id join groups gr on gr.id = g.group_id where gr.name = 'Makers ${run}'`);
  if (size !== '15') throw new Error(`expected a 15x15 game, got ${size}`);
  step('Alice started the new 15×15 puzzle for the group');
  await alice.screenshot({ path: `${OUT}/make-alice-game.png` });

  console.log(errs.length ? 'ERRORS:\n' + errs.join('\n') : 'No page errors');
  await browser.close();
  restore();
})().catch((e) => {
  restore();
  console.error('FAILED:', e.message.split('\n')[0]);
  console.log(errs.join('\n'));
  process.exit(1);
});
