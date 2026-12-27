// Custom letter colors: the group settings picker hides colors too close to
// another member's, keeps extras in a "More colors" dropdown, and remembers picks.
//   node tests/e2e-colors.cjs <screenshot folder>
const { chromium, devices } = require('playwright');
const { execSync } = require('child_process');
const { createClient } = require('@supabase/supabase-js');
const BASE = process.env.BASE || 'http://localhost:8081', OUT = process.argv[2] || '.';
const run = Date.now().toString(36);
const status = JSON.parse(execSync('npx supabase status -o json', { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }));
const sql = (q) => execSync(`psql "${status.DB_URL}" -tA -v ON_ERROR_STOP=1`, { input: q, encoding: 'utf8' }).trim();
const errs = [];
const vis = (l) => l.filter({ visible: true }).first();

async function user(name) {
  const c = createClient(status.API_URL, status.ANON_KEY, { auth: { persistSession: false } });
  const email = `colors-${name}-${run}@example.com`;
  const { data } = await c.auth.signUp({ email, password: 'correct-horse-battery', options: { data: { display_name: name } } });
  return { c, id: data.user.id, email };
}

(async () => {
  const ana = await user('Ana'), sam = await user('Sam');
  const { data: g } = await ana.c.rpc('create_group', { group_name: `Color crew ${run}` });
  sql(`insert into group_members (group_id, user_id) values ('${g.id}', '${sam.id}')`);
  await sam.c.rpc('set_my_color', { g: g.id, new_color: '#00695c' }); // Sam: teal

  const b = await chromium.launch();
  const { defaultBrowserType, ...iphone } = devices['iPhone 13'];
  const p = await (await b.newContext(iphone)).newPage();
  p.on('pageerror', (e) => errs.push(e.message));
  await p.goto(BASE + '/', { waitUntil: 'load' });
  await p.getByTestId('email').fill(ana.email); await p.getByTestId('password').fill('correct-horse-battery'); await p.getByTestId('submit').click();
  await p.waitForTimeout(2500);
  await p.goto(`${BASE}/group/${g.id}/settings`, { waitUntil: 'load' });
  await vis(p.getByTestId('more-colors-toggle')).waitFor({ timeout: 20000 });
  if (await p.getByTestId('more-colors').count()) throw new Error('more colors should start closed');
  await vis(p.getByTestId('more-colors-toggle')).locator('xpath=..').screenshot({ path: `${OUT}/colors-closed.png` });
  await vis(p.getByTestId('more-colors-toggle')).click();
  await vis(p.getByTestId('more-colors')).waitFor({ timeout: 5000 });
  console.log('✓ "More colors" opens as a dropdown');
  const bubbles = await p.locator('[data-testid="more-colors"] > *').count();

  // Sam's teal and colors near it aren't offered at all.
  const near = await p.locator(`[aria-label="Too close to Sam's color"], [aria-label="Color taken by Sam"], [data-testid="color-#00695c"]`).count();
  if (near !== 0) throw new Error(`${near} colors near Sam are still shown`);
  const { CUSTOM_SWATCHES } = await import('../app/lib/colors.ts');
  console.log(`✓ colors near Sam's teal are hidden (${bubbles} of ${CUSTOM_SWATCHES.length} more colors shown)`);

  // Tap two bubbles from the bigger set: each is saved and lands in Recent, newest first.
  const pickable = p.locator('[data-testid="more-colors"] [aria-label="Choose this color"]');
  const first = (await pickable.nth(30).getAttribute('data-testid')).slice(7);
  await pickable.nth(30).click();
  await vis(p.getByTestId('recent-colors')).waitFor({ timeout: 10000 });
  await p.waitForTimeout(800);
  const second = (await pickable.nth(5).getAttribute('data-testid')).slice(7);
  await pickable.nth(5).click();
  await p.waitForFunction((c) => !!document.querySelector(`[data-testid="recent-${c}"]`), second, { timeout: 10000 });
  await p.waitForTimeout(800);
  const stored = sql(`select color from group_members where group_id = '${g.id}' and user_id = '${ana.id}'`);
  if (stored !== second) throw new Error(`stored ${stored}, expected ${second}`);
  const recent = await p.locator('[data-testid="recent-colors"] [data-testid^="recent-#"]').evaluateAll((els) => els.map((e) => e.dataset.testid.slice(7)));
  if (recent.join() !== [second, first].join()) throw new Error(`recent: ${recent}`);
  console.log(`✓ picked ${first} then ${second}; Recent shows ${recent.join(', ')}`);
  const dupes = await p.locator(`[data-testid$="${second}"]`).count();
  if (dupes !== 1) throw new Error(`current color shown ${dupes} times`);
  await vis(p.getByTestId('more-colors')).locator('xpath=..').screenshot({ path: `${OUT}/colors-picker.png` });

  console.log(errs.length ? 'ERRORS:\n' + errs.join('\n') : 'No page errors');
  await b.close();
  if (errs.length) throw new Error('page errors');
})().catch((e) => { console.error('FAILED', e.message.split('\n')[0]); process.exitCode = 1; })
  .finally(() => process.exit(process.exitCode ?? 0));
