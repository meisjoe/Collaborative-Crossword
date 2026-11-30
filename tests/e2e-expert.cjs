// Expert (21x21) in the picker and on the board, phone and desktop.
const { chromium } = require('playwright');
const BASE = process.env.BASE || 'http://localhost:8081', OUT = process.argv[2];
const run = Date.now().toString(36);
const errs = [];
(async () => {
  const b = await chromium.launch();
  const out = [];
  for (const [label, vp] of [['phone', { width: 390, height: 844 }], ['desktop', { width: 1280, height: 900 }]]) {
    const ctx = await b.newContext({ viewport: vp, deviceScaleFactor: 2 });
    const p = await ctx.newPage();
    p.on('pageerror', (e) => errs.push(`${label}: ${e.message}`));
    await p.goto(BASE + '/', { waitUntil: 'load' });
    await p.getByTestId('switch-mode').click(); await p.getByTestId('name').fill('Ace ' + label); await p.getByTestId('email').fill(`ace-${label}-${run}@example.com`);
    await p.getByTestId('password').fill('correct-horse-battery'); await p.getByTestId('submit').click();
    await p.getByTestId('choice-expert').waitFor({ timeout: 30000 });
    out.push(`${label} picker expert card: ${(await p.getByTestId('choice-expert').innerText()).replace(/\n/g, ' | ')}`);
    await p.getByTestId('puzzle-picker').screenshot({ path: `${OUT}/expert-${label}-picker.png` });
    await p.getByTestId('choice-expert').click();
    await p.getByTestId('grid').waitFor({ timeout: 20000 });
    await p.waitForTimeout(800);
    const info = await p.evaluate(() => ({ cells: document.querySelectorAll('[data-testid^="cell-"]').length, size: Math.round(document.querySelector('[data-testid^="cell-"]').getBoundingClientRect().width) }));
    out.push(`${label} board: ${info.cells} squares, ${info.size}px each; ${await p.getByTestId('difficulty').innerText()}`);
    await p.keyboard.type('ABC');
    await p.screenshot({ path: `${OUT}/expert-${label}-board.png` });
    await ctx.close();
  }
  console.log(out.join('\n'));
  console.log(errs.length ? 'ERRORS:\n' + errs.join('\n') : 'No page errors');
  await b.close();
})().catch((e) => { console.error('FAILED', e.message.split('\n')[0]); console.log(errs.join('\n')); process.exit(1); });
