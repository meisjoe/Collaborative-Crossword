// Browser test: after a group finishes, anyone can start the next puzzle
// (using one of their own free puzzles) and the others join it free.
//   node tests/e2e-next-puzzle.cjs <screenshot folder>     (app on http://localhost:8081)
const { chromium } = require('playwright');
const { execSync } = require('child_process');
const BASE = 'http://localhost:8081', OUT = process.argv[2] || '.';
const DB = 'postgresql://postgres:postgres@127.0.0.1:54322/postgres';
const sql = (q) => execSync(`psql "${DB}" -tA -v ON_ERROR_STOP=1`, { input: q, encoding: 'utf8' }).trim();
const run = Date.now().toString(36);
const errs = [];
const step = (s) => console.log('✓', s);
const vis = (loc) => loc.filter({ visible: true }).first();

async function newUser(browser, name, viewport) {
  const ctx = await browser.newContext({ viewport, deviceScaleFactor: 2 });
  const p = await ctx.newPage();
  p.on('pageerror', (e) => errs.push(`${name} ${e.message}`));
  p.on('dialog', (d) => d.accept());
  await p.goto(BASE + '/', { waitUntil: 'networkidle' });
  await p.getByTestId('switch-mode').click(); await p.getByTestId('name').fill(`${name} ${run.slice(-4)}`);
  await p.getByTestId('email').fill(`${name.toLowerCase()}-next-${run}@example.com`);
  await p.getByTestId('password').fill('correct-horse-battery');
  await p.getByTestId('submit').click();
  await p.getByText('New puzzle').waitFor({ timeout: 20000 });
  return p;
}
const freeUsed = (name) =>
  Number(sql(`select count(*) from games g join profiles p on p.id = g.started_by where p.display_name = '${name} ${run.slice(-4)}' and g.paid_with = 'free'`));

(async () => {
  const browser = await chromium.launch();
  const alice = await newUser(browser, 'Alice', { width: 1280, height: 860 });
  const bob = await newUser(browser, 'Bob', { width: 390, height: 844 });

  // Friends, a group, and a first group puzzle started by Bob.
  await alice.getByText('Friends', { exact: true }).filter({ visible: true }).first().click();
  const link = await alice.getByText(/\/f\/[A-Z0-9]{8}/).textContent();
  await bob.goto(link, { waitUntil: 'networkidle' });
  await bob.getByText(/You and Alice .* are friends/).waitFor();
  await bob.goto(BASE + '/new-group', { waitUntil: 'networkidle' });
  await bob.getByTestId('group-name').fill('Next Testers');
  await bob.getByText(`Alice ${run.slice(-4)}`, { exact: true }).click();
  await bob.getByTestId('create-group').click();
  await vis(bob.getByTestId('choice-easy')).click();
  await bob.getByTestId('grid').filter({ visible: true }).first().waitFor({ timeout: 20000 });
  const firstGame = bob.url();
  await alice.goto(firstGame, { waitUntil: 'networkidle' });
  await alice.getByTestId('grid').filter({ visible: true }).first().waitFor({ timeout: 20000 });
  step(`Bob started the first group puzzle (Bob free used: ${freeUsed('Bob')}, Alice: ${freeUsed('Alice')})`);

  // Finish it quickly by revealing.
  await alice.getByTestId('help').click();
  await alice.getByTestId('help-reveal-puzzle').click();
  await alice.getByTestId('solved-banner').waitFor({ timeout: 15000 });
  await bob.getByTestId('solved-banner').waitFor({ timeout: 15000 });
  await bob.getByTestId('start-next').waitFor();
  step('Both see the solved banner with "Start the next puzzle"');
  await bob.screenshot({ path: `${OUT}/next-bob-solved.png` });

  // Alice starts the next one; Bob sees it and joins.
  await alice.getByTestId('start-next').click();
  // The picker opens with puzzles nobody in the group has seen; pick the medium one.
  await vis(alice.getByTestId('choice-medium')).click();
  await alice.waitForURL((u) => u.toString() !== firstGame && /\/game\//.test(u.toString()), { timeout: 15000 });
  const nextGame = alice.url();
  await alice.getByTestId('grid').filter({ visible: true }).first().waitFor({ timeout: 20000 });
  step('Alice started the next puzzle and moved to it');
  await vis(bob.getByText(/Alice .* started the next puzzle/)).waitFor({ timeout: 10000 });
  await bob.screenshot({ path: `${OUT}/next-bob-join.png` });
  await vis(bob.getByTestId('join-next')).click();
  await bob.waitForURL(nextGame, { timeout: 15000 });
  await bob.getByTestId('grid').filter({ visible: true }).first().waitFor({ timeout: 20000 });
  step(`Bob saw "${await vis(bob.getByText(/started the next puzzle/)).textContent().catch(() => 'Alice … started the next puzzle')}" and joined it`);

  const a = freeUsed('Alice'), b = freeUsed('Bob');
  if (a !== 1 || b !== 1) throw new Error(`expected Alice 1 and Bob 1 free puzzles used, got Alice ${a}, Bob ${b}`);
  step('Free puzzles used: Bob 1 (first puzzle), Alice 1 (next puzzle); joining cost nothing');

  console.log(errs.length ? 'ERRORS:\n' + errs.join('\n') : 'No page errors');
  await browser.close();
})().catch((e) => {
  console.error('FAILED:', e.message.split('\n')[0]);
  console.log(errs.join('\n'));
  process.exit(1);
});
