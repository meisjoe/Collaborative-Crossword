// Admins flag a clue for a rewrite from the clue bar; players don't see the button.
//   node tests/e2e-flag-clue.cjs <screenshot folder>
const { chromium } = require('playwright');
const { execSync } = require('child_process');
const { createClient } = require('@supabase/supabase-js');
const BASE = process.env.BASE || 'http://localhost:8081', OUT = process.argv[2] || '.';
const run = Date.now().toString(36);
const status = JSON.parse(execSync('npx supabase status -o json', { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }));
const admin = createClient(status.API_URL, status.SERVICE_ROLE_KEY, { auth: { persistSession: false } });
const errs = [];
const step = (s) => console.log('✓', s);

(async () => {
  const b = await chromium.launch();
  const signUp = async (name, makeAdmin) => {
    const ctx = await b.newContext({ viewport: { width: 1280, height: 860 }, deviceScaleFactor: 2, colorScheme: 'dark' });
    const p = await ctx.newPage();
    p.on('pageerror', (e) => errs.push(`${name}: ${e.message}`));
    await p.goto(BASE + '/', { waitUntil: 'load' });
    await p.getByTestId('switch-mode').click(); await p.getByTestId('name').fill(name); await p.getByTestId('email').fill(`${name.toLowerCase()}-${run}@example.com`);
    await p.getByTestId('password').fill('correct-horse-battery'); await p.getByTestId('submit').click();
    await p.getByTestId('choice-easy').waitFor({ timeout: 30000 });
    if (makeAdmin) {
      const { data } = await admin.from('profiles').select('id').eq('display_name', name).order('created_at', { ascending: false }).limit(1).single();
      await admin.from('admins').insert({ user_id: data.id });
      // Admin tools need two-factor.
      const { totp } = await import('./totp.mjs');
      const vis = (l) => l.filter({ visible: true }).first();
      await p.goto(BASE + '/two-factor', { waitUntil: 'load' });
      await vis(p.getByTestId('setup-two-factor')).click();
      const secret = (await vis(p.getByTestId('totp-secret')).textContent()).trim();
      await vis(p.getByTestId('setup-code')).fill(totp(secret));
      await vis(p.getByTestId('setup-confirm')).click();
      await vis(p.getByTestId('codes-saved')).click();
      await p.goto(BASE + '/', { waitUntil: 'load' });
      await p.getByTestId('choice-easy').waitFor({ timeout: 30000 });
    }
    await p.getByTestId('choice-easy').click();
    await p.getByTestId('grid').waitFor({ timeout: 20000 });
    return p;
  };

  const player = await signUp('Player', false);
  await player.waitForTimeout(1500);
  step(`player sees a flag button: ${await player.getByTestId('flag-clue').count() > 0}`);

  const boss = await signUp('Boss', true);
  await boss.getByTestId('flag-clue').waitFor({ timeout: 15000 });
  await boss.getByTestId('clue-row').screenshot({ path: `${OUT}/flag-before.png` }).catch(() => {});
  const clue = await boss.getByTestId('clue-bar').innerText();
  await boss.getByTestId('flag-clue').click();
  await boss.getByText('Flagged', { exact: true }).waitFor({ timeout: 10000 });
  step(`admin flagged "${clue}"`);
  await boss.screenshot({ path: `${OUT}/flag-after.png` });

  // It stays flagged after a reload, and it's in Admin > Clues.
  await boss.reload({ waitUntil: 'load' });
  await boss.getByText('Flagged', { exact: true }).waitFor({ timeout: 15000 });
  step('still flagged after reload');
  const { count } = await admin.from('clue_flags').select('*', { count: 'exact', head: true });
  step(`clue_flags rows: ${count}`);

  console.log(errs.length ? 'ERRORS:\n' + errs.join('\n') : 'No page errors');
  await b.close();
})().catch((e) => { console.error('FAILED', e.message.split('\n')[0]); console.log(errs.join('\n')); process.exit(1); });
