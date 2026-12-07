// The puzzle keyboard keeps letters where the phone's own keyboard has them:
// equal key widths on every row, the middle row set in half a key, Z under S
// (Shift's place to its left), Delete at the right end. Checked on an iPhone
// and an Android-sized screen.
//   node tests/e2e-keyboard.cjs <screenshot folder>
const { chromium, devices } = require('playwright');
const { execSync } = require('child_process');
const { createClient } = require('@supabase/supabase-js');
const BASE = process.env.BASE || 'http://localhost:8081', OUT = process.argv[2] || '.';
const run = Date.now().toString(36);
const status = JSON.parse(execSync('npx supabase status -o json', { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }));
const errs = [];
const step = (s) => console.log('✓', s);
const near = (a, b, what) => { if (Math.abs(a - b) > 1) throw new Error(`${what}: ${a.toFixed(1)} vs ${b.toFixed(1)}`); };

(async () => {
  const c = createClient(status.API_URL, status.ANON_KEY, { auth: { persistSession: false } });
  const email = `keys-${run}@example.com`;
  await c.auth.signUp({ email, password: 'correct-horse-battery', options: { data: { display_name: 'Keys' } } });
  const { data: game } = await c.rpc('start_game', { g: null, want_size: 15, want_difficulty: 'easy' });
  const b = await chromium.launch();
  for (const name of ['iPhone 13', 'Pixel 7']) {
    const { defaultBrowserType, ...dev } = devices[name];
    const p = await (await b.newContext(dev)).newPage();
    p.on('pageerror', (e) => errs.push(e.message));
    await p.goto(BASE + '/', { waitUntil: 'load' });
    await p.getByTestId('email').fill(email); await p.getByTestId('password').fill('correct-horse-battery'); await p.getByTestId('submit').click();
    await p.getByTestId('choice-easy').waitFor({ timeout: 30000 });
    await p.goto(`${BASE}/game/${game.id}`, { waitUntil: 'load' });
    await p.getByTestId('key-Q').waitFor({ timeout: 20000 });
    const box = async (k) => p.getByTestId(`key-${k}`).boundingBox();
    const [Q, W, P, A, S, L, Z, M, del] = await Promise.all(['Q', 'W', 'P', 'A', 'S', 'L', 'Z', 'M', 'backspace'].map(box));
    const vw = p.viewportSize().width;
    near(Q.width, A.width, 'top and middle keys same width');
    near(Q.width, Z.width, 'top and bottom keys same width');
    near(A.x, (Q.x + W.x) / 2, 'A set in half a key');
    near(L.x + L.width, P.x + P.width - (W.x - Q.x) / 2, 'L set in half a key from the right');
    near(Z.x, S.x, 'Z under S');
    near(del.x + del.width, P.x + P.width, 'Delete ends under P');
    step(`${name} (${vw} wide): keys ${Q.width.toFixed(1)}×${Q.height.toFixed(0)}, gap ${(W.x - Q.x - Q.width).toFixed(1)}, Q at ${Q.x.toFixed(1)}, A at ${A.x.toFixed(1)}, Z at ${Z.x.toFixed(1)}, M ends ${(M.x + M.width).toFixed(1)}, Delete ${del.x.toFixed(1)}–${(del.x + del.width).toFixed(1)}`);
    await p.getByTestId('key-Z').tap();
    await p.waitForTimeout(400);
    await p.screenshot({ path: `${OUT}/keyboard-${name.replace(/\s/g, '-')}.png` });
  }
  console.log(errs.length ? 'ERRORS:\n' + errs.join('\n') : 'No page errors');
  await b.close();
})().catch((e) => { console.error('FAILED', e.message.split('\n')[0]); console.log(errs.join('\n')); process.exit(1); });
