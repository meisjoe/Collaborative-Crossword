const { chromium } = require('playwright');
const BASE = 'http://localhost:8081', OUT = process.argv[2];
const run = Date.now().toString(36);
const errs = [];
(async () => {
  const b = await chromium.launch();
  const out = [];
  for (const [label, vp] of [['phone', { width: 390, height: 844 }], ['desktop', { width: 1280, height: 860 }]]) {
    const ctx = await b.newContext({ viewport: vp, deviceScaleFactor: 2 });
    const p = await ctx.newPage();
    p.on('pageerror', e => errs.push(`${label} ${e.message}`));
    await p.goto(BASE + '/', { waitUntil: 'networkidle' });
    await p.getByTestId('name').fill('Big ' + label); await p.getByTestId('email').fill(`big-${label}-${run}@example.com`);
    await p.getByTestId('password').fill('correct-horse-battery'); await p.getByTestId('submit').click();
    await p.getByText('New puzzle').waitFor({ timeout: 20000 });
    await p.getByText('Medium', { exact: true }).first().click();
    await p.screenshot({ path: `${OUT}/big-${label}-home.png` });
    await p.getByTestId('start-solo').click();
    await p.getByTestId('grid').waitFor({ timeout: 20000 });
    await p.waitForTimeout(800);
    const info = await p.evaluate(() => { const c = document.querySelector('[data-testid^="cell-"]').getBoundingClientRect(); return { cell: Math.round(c.width), cells: document.querySelectorAll('[data-testid^="cell-"]').length }; });
    out.push(`${label}: ${info.cells} squares, square size ${info.cell}px`);
    await p.screenshot({ path: `${OUT}/big-${label}-start.png` });
    if (label === 'phone') {
      // Jump to the last clue: the grid should scroll to it
      for (let i = 0; i < 25; i++) await p.getByLabel('Previous clue').click();
      await p.waitForTimeout(700);
      await p.screenshot({ path: `${OUT}/big-phone-scrolled.png` });
      const sel = await p.evaluate(() => { const v = document.querySelector('[data-testid="grid-viewport"]').getBoundingClientRect();
        const cells = [...document.querySelectorAll('[data-testid^="cell-"]')]; const s = cells.find(c => getComputedStyle(c).backgroundColor === 'rgb(246, 211, 107)');
        if (!s) return 'no selected cell'; const r = s.getBoundingClientRect(); return (r.left >= v.left - 1 && r.right <= v.right + 1 && r.top >= v.top - 1 && r.bottom <= v.bottom + 1) ? 'selected square visible' : `selected square OFF screen ${JSON.stringify(r)} vs ${JSON.stringify(v)}`; });
      out.push('phone after jumping clues: ' + sel);
      await p.keyboard.type('ABC');
      await p.getByTestId('zoom-toggle').click();
      await p.waitForTimeout(500);
      const whole = await p.evaluate(() => Math.round(document.querySelector('[data-testid^="cell-"]').getBoundingClientRect().width));
      out.push(`phone whole-grid view: square size ${whole}px`);
      await p.screenshot({ path: `${OUT}/big-phone-whole.png` });
    }
    await ctx.close();
  }
  console.log(out.join('\n'));
  console.log(errs.length ? 'ERRORS:\n' + errs.join('\n') : 'No page errors');
  await b.close();
})().catch(e => { console.error('FAILED', e.message.split('\n')[0]); console.log(errs.join('\n')); process.exit(1); });
