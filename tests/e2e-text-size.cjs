// Me → Appearance → Clue text size makes the clue, hints and clue list bigger
// in puzzles, and is remembered on the device.
//   node tests/e2e-text-size.cjs <screenshot folder>
const { chromium } = require('playwright');
const BASE = process.env.BASE || 'http://localhost:8081', OUT = process.argv[2] || '.';
const run = Date.now().toString(36);
const errs = [];
const step = (s) => console.log('✓', s);

(async () => {
  const b = await chromium.launch();
  const p = await (await b.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 })).newPage();
  p.on('pageerror', (e) => errs.push(e.message));
  await p.goto(BASE + '/', { waitUntil: 'load' });
  await p.getByTestId('switch-mode').click(); await p.getByTestId('name').fill('Big Print'); await p.getByTestId('email').fill(`big-${run}@example.com`);
  await p.getByTestId('password').fill('correct-horse-battery'); await p.getByTestId('submit').click();
  await p.getByTestId('choice-easy').waitFor({ timeout: 30000 });
  const clueSize = async () => p.getByTestId('clue-bar').evaluate((el) => parseFloat(getComputedStyle(el).fontSize));

  await p.getByTestId('choice-easy').click();
  await p.getByTestId('grid').filter({ visible: true }).first().waitFor({ timeout: 20000 });
  const before = await clueSize();
  const gameUrl = p.url();

  await p.goto(BASE + '/me', { waitUntil: 'load' });
  await p.getByTestId('text-size-largest').filter({ visible: true }).first().click();
  await p.getByTestId('text-size-sample').filter({ visible: true }).first().screenshot({ path: `${OUT}/text-size-sample.png` });
  await p.goto(gameUrl, { waitUntil: 'load' }); // a reload: the choice is remembered
  await p.getByTestId('grid').filter({ visible: true }).first().waitFor({ timeout: 20000 });
  await p.waitForTimeout(800);
  const after = await clueSize();
  step(`clue text: ${before}px normally, ${after}px at Largest (after a reload)`);
  if (!(after > before * 1.5)) throw new Error('clue text did not grow');
  await p.screenshot({ path: `${OUT}/text-size-largest.png` });
  console.log(errs.length ? 'ERRORS:\n' + errs.join('\n') : 'No page errors');
  await b.close();
})().catch((e) => { console.error('FAILED', e.message.split('\n')[0]); console.log(errs.join('\n')); process.exit(1); });
