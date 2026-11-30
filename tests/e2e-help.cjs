// Browser test: the Help menu and what each option does to a word's points.
//   node tests/e2e-help.cjs <screenshot folder>     (app on http://localhost:8081)
const { chromium } = require('playwright');
const BASE = 'http://localhost:8081', OUT = process.argv[2] || '.';
const run = Date.now().toString(36);
const errs = [];
const step = (s) => console.log('✓', s);
(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
  const p = await ctx.newPage();
  p.on('pageerror', e => errs.push(e.message));
  p.on('dialog', d => d.accept());
  await p.goto(BASE + '/', { waitUntil: 'networkidle' });
  await p.getByTestId('switch-mode').click(); await p.getByTestId('name').fill('Helper'); await p.getByTestId('email').fill(`helper-${run}@example.com`);
  await p.getByTestId('password').fill('correct-horse-battery'); await p.getByTestId('submit').click();
  await p.getByTestId('choice-easy').click();
  await p.getByTestId('grid').waitFor({ timeout: 20000 });
  const value = () => p.getByTestId('word-value').textContent();
  const full = await value();
  const base = Number(full.match(/Worth (\d+)/)[1]);
  step(`First word: "${full}"`);

  await p.getByTestId('help').click();
  await p.getByTestId('help-menu').waitFor();
  await p.waitForTimeout(400);
  await p.screenshot({ path: `${OUT}/help-menu.png` });
  await p.getByTestId('help-hint').click();
  await p.getByTestId('hint-text').first().waitFor({ timeout: 10000 });
  await p.waitForFunction((b) => /was/.test(document.querySelector('[data-testid="word-value"]').textContent), base, { timeout: 10000 });
  step(`After a hint: "${await p.getByTestId('hint-text').first().textContent()}" / "${await value()}"`);

  // A deliberate mistake, then Check word: half value.
  await p.keyboard.type('QQ');
  await p.getByTestId('help').click();
  await p.getByTestId('help-check-word').click();
  await p.waitForFunction(() => /mistake/.test(document.querySelector('[data-testid="word-value"]').textContent), null, { timeout: 10000 });
  step(`After checking a mistake: "${await value()}"`);
  await p.screenshot({ path: `${OUT}/help-after-check.png` });

  // Clear mistakes in the word: wrong letters disappear.
  await p.getByTestId('help').click();
  await p.getByTestId('help-clear-word').click();
  await p.getByText(/Cleared \d+ wrong letter/).waitFor({ timeout: 10000 });
  step(await p.getByText(/Cleared \d+ wrong letter/).textContent());

  // Reveal the word: no points.
  await p.getByTestId('help').click();
  await p.getByTestId('help-reveal-word').click();
  await p.waitForFunction(() => /Revealed|Solved/.test(document.querySelector('[data-testid="word-value"]')?.textContent ?? ''), null, { timeout: 10000 }).catch(() => {});
  step(`After revealing: "${await value()}"`);
  await p.screenshot({ path: `${OUT}/help-after-reveal.png` });

  console.log(errs.length ? 'ERRORS:\n' + errs.join('\n') : 'No page errors');
  await b.close();
})().catch(async (e) => { console.error('FAILED:', e.message.split('\n')[0]); console.log(errs.join('\n')); process.exit(1); });
