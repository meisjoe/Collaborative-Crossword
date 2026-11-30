// Browser test: members pick their own color per group, and others see it live.
//   node tests/e2e-colors.cjs <screenshot folder>     (app on http://localhost:8081)
const { chromium } = require('playwright');
const BASE = 'http://localhost:8081', OUT = process.argv[2] || '.';
const run = Date.now().toString(36).slice(-4);
const errs = [];
const step = (s) => console.log('✓', s);
const vis = (loc) => loc.filter({ visible: true }).first();
const PURPLE = '#9333ea', PINK = '#db2777';
const rgb = (hex) => `rgb(${parseInt(hex.slice(1, 3), 16)}, ${parseInt(hex.slice(3, 5), 16)}, ${parseInt(hex.slice(5, 7), 16)})`;

async function newUser(browser, name, viewport) {
  const ctx = await browser.newContext({ viewport, deviceScaleFactor: 2 });
  const p = await ctx.newPage();
  p.on('pageerror', (e) => errs.push(`${name} ${e.message}`));
  await p.goto(BASE + '/', { waitUntil: 'networkidle' });
  await p.getByTestId('switch-mode').click(); await p.getByTestId('name').fill(`${name} ${run}`);
  await p.getByTestId('email').fill(`${name.toLowerCase()}-colors-${run}-${Date.now()}@example.com`);
  await p.getByTestId('password').fill('correct-horse-battery');
  await p.getByTestId('submit').click();
  await p.getByText('New puzzle').waitFor({ timeout: 20000 });
  return p;
}
// Color of the letter Bob typed, as Alice sees it.
const letterColor = (page, idx) =>
  page.evaluate((i) => {
    const cells = [...document.querySelectorAll(`[data-testid="cell-${i}"]`)].filter((c) => c.offsetParent !== null);
    const letter = [...cells[0].querySelectorAll('div')].reverse().find((d) => /^[A-Z]$/.test(d.textContent.trim()));
    return letter ? getComputedStyle(letter).color : null;
  }, idx);

(async () => {
  const browser = await chromium.launch();
  const alice = await newUser(browser, 'Alice', { width: 1280, height: 860 });
  const bob = await newUser(browser, 'Bob', { width: 390, height: 844 });

  await alice.getByText('Friends', { exact: true }).filter({ visible: true }).first().click();
  const link = await alice.getByText(/\/f\/[A-Z0-9]{8}/).textContent();
  await bob.goto(link, { waitUntil: 'networkidle' });
  await bob.getByText(/are friends/).waitFor();
  await bob.goto(BASE + '/new-group', { waitUntil: 'networkidle' });
  await bob.getByTestId('group-name').fill('Color Testers');
  await bob.getByText(`Alice ${run}`, { exact: true }).click();
  await bob.getByTestId('create-group').click();
  await vis(bob.getByTestId('choice-easy')).waitFor();
  const groupUrl = bob.url();

  // Bob picks purple in the group's settings.
  await vis(bob.getByTestId('group-settings')).click(); // colors live in group settings now
  await vis(bob.getByTestId(`color-${PURPLE}`)).click();
  await vis(bob.getByLabel('Your color')).waitFor({ timeout: 10000 });
  step('Bob picked purple');
  await bob.screenshot({ path: `${OUT}/colors-bob-picker.png` });

  // Alice sees purple as taken.
  await alice.goto(groupUrl + '/settings', { waitUntil: 'networkidle' });
  await vis(alice.getByLabel(`Color taken by Bob ${run}`)).waitFor({ timeout: 10000 });
  step('Alice sees purple marked as taken by Bob');

  // Group puzzle: Bob types; Alice sees his letter in purple, then pink after he switches.
  await bob.goto(groupUrl, { waitUntil: 'networkidle' }); // back from settings to the group's puzzles
  await vis(bob.getByTestId('choice-easy')).click();
  await bob.getByTestId('grid').filter({ visible: true }).first().waitFor({ timeout: 20000 });
  const gameUrl = bob.url();
  await alice.goto(gameUrl, { waitUntil: 'networkidle' });
  await alice.getByTestId('grid').filter({ visible: true }).first().waitFor({ timeout: 20000 });
  const firstCell = await bob.evaluate(() => {
    const c = [...document.querySelectorAll('[data-testid^="cell-"]')].find((e) => e.offsetParent !== null);
    return Number(c.dataset.testid.slice(5));
  });
  await vis(bob.getByTestId(`cell-${firstCell}`)).click();
  await vis(bob.getByTestId('key-Q')).click();
  await alice.waitForFunction((i) => [...document.querySelectorAll(`[data-testid="cell-${i}"]`)].some((c) => c.textContent.includes('Q')), firstCell, { timeout: 10000 });
  const c1 = await letterColor(alice, firstCell);
  if (c1 !== rgb(PURPLE)) throw new Error(`expected Bob's letter in purple ${rgb(PURPLE)}, got ${c1}`);
  step('Alice sees Bob\'s letter in purple');

  await bob.goto(groupUrl, { waitUntil: 'networkidle' });
  await vis(bob.getByTestId('group-settings')).click(); // colors live in group settings now
  await vis(bob.getByTestId(`color-${PINK}`)).click();
  await alice.waitForFunction(
    ([i, want]) => {
      const cells = [...document.querySelectorAll(`[data-testid="cell-${i}"]`)].filter((c) => c.offsetParent !== null);
      const letter = [...cells[0].querySelectorAll('div')].reverse().find((d) => /^[A-Z]$/.test(d.textContent.trim()));
      return letter && getComputedStyle(letter).color === want;
    },
    [firstCell, rgb(PINK)],
    { timeout: 10000 },
  );
  step('Bob switched to pink and Alice\'s view updated live');
  await alice.screenshot({ path: `${OUT}/colors-alice-game.png` });

  console.log(errs.length ? 'ERRORS:\n' + errs.join('\n') : 'No page errors');
  await browser.close();
})().catch((e) => {
  console.error('FAILED:', e.message.split('\n')[0]);
  console.log(errs.join('\n'));
  process.exit(1);
});
