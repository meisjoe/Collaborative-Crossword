// Browser test: turn on two-factor (QR/key, first code, recovery codes), sign in
// with a password + app code, sign in with an emailed code + a recovery code.
//   node tests/e2e-two-factor.cjs <screenshot folder>     (app on http://localhost:8081)
const { chromium } = require('playwright');
const BASE = 'http://localhost:8081', OUT = process.argv[2] || '.';
const run = Date.now().toString(36).slice(-5);
const errs = [];
const step = (s) => console.log('✓', s);
const vis = (loc) => loc.filter({ visible: true }).first();
const email = `tfa-${run}@example.com`;
const PASSWORD = 'correct-horse-battery';

(async () => {
  const { totp } = await import('./totp.mjs');
  const { latestCode, clearMail } = await import('./mail.mjs');
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
  const p = await ctx.newPage();
  p.on('pageerror', (e) => errs.push(e.message));
  p.on('dialog', (d) => d.accept());
  // Signed in: the tab bar shows (the app returns to the page you signed out from).
  const signedIn = () => vis(p.getByText('Leaders', { exact: true })).waitFor({ timeout: 20000 });
  const signOut = async () => {
    await p.goto(BASE + '/me', { waitUntil: 'networkidle' });
    await vis(p.getByText('Sign out', { exact: true })).click();
    await p.getByTestId('email').waitFor({ timeout: 10000 });
  };

  await p.goto(BASE + '/', { waitUntil: 'networkidle' });
  await p.getByTestId('name').fill(`Tess ${run}`);
  await p.getByTestId('email').fill(email);
  await p.getByTestId('password').fill(PASSWORD);
  await p.getByTestId('submit').click();
  await p.getByText('New puzzle').waitFor({ timeout: 20000 });

  // Turn it on.
  await p.goto(BASE + '/me', { waitUntil: 'networkidle' });
  await vis(p.getByTestId('open-two-factor')).click();
  await vis(p.getByTestId('setup-two-factor')).click();
  const secret = (await vis(p.getByTestId('totp-secret')).textContent()).trim();
  await p.screenshot({ path: `${OUT}/two-factor-setup.png` });
  await vis(p.getByTestId('setup-code')).fill(totp(secret));
  await vis(p.getByTestId('setup-confirm')).click();
  await vis(p.getByTestId('recovery-codes')).waitFor({ timeout: 10000 });
  const codes = (await vis(p.getByTestId('recovery-codes')).innerText()).match(/[A-Z2-9]{5}-[A-Z2-9]{5}/g);
  if (codes?.length !== 10) throw new Error(`expected 10 recovery codes, got ${codes?.length}`);
  await p.screenshot({ path: `${OUT}/two-factor-codes.png` });
  await vis(p.getByTestId('codes-saved')).click();
  await vis(p.getByTestId('two-factor-on')).waitFor();
  step('Turned on two-factor by scanning/entering the key and saved 10 recovery codes');

  // Password sign-in now asks for the app code.
  await signOut();
  await p.getByTestId('switch-mode').click();
  await p.getByTestId('email').fill(email);
  await p.getByTestId('password').fill(PASSWORD);
  await p.getByTestId('submit').click();
  await vis(p.getByTestId('app-code-input')).waitFor({ timeout: 15000 });
  await p.screenshot({ path: `${OUT}/two-factor-prompt.png` });
  await vis(p.getByTestId('app-code-input')).fill(String((Number(totp(secret)) + 1) % 1e6).padStart(6, '0'));
  await vis(p.getByTestId('two-factor-submit')).click();
  await vis(p.getByText(/That code didn't work/)).waitFor({ timeout: 10000 });
  await vis(p.getByTestId('app-code-input')).fill(totp(secret));
  await vis(p.getByTestId('two-factor-submit')).click();
  await signedIn();
  step('Password sign-in needed the app code (a wrong one was refused)');

  // Emailed-code sign-in, then a recovery code for a "lost phone".
  await signOut();
  await p.getByTestId('switch-mode').click();
  await p.getByTestId('email').fill(email);
  await vis(p.getByTestId('email-code-instead')).click();
  await clearMail(email);
  await vis(p.getByTestId('signin-code-send')).click();
  const { code } = await latestCode(email);
  await vis(p.getByTestId('signin-code-input')).fill(code);
  await p.screenshot({ path: `${OUT}/signin-email-code.png` });
  await vis(p.getByTestId('signin-code-confirm')).click();
  await vis(p.getByTestId('app-code-input')).waitFor({ timeout: 15000 });
  step('Signed in with an emailed code; two-factor still asked for the app code');
  await vis(p.getByTestId('toggle-recovery')).click();
  await vis(p.getByTestId('recovery-code-input')).fill(codes[0]);
  await vis(p.getByTestId('two-factor-submit')).click();
  await signedIn();
  await p.goto(BASE + '/two-factor', { waitUntil: 'networkidle' });
  await vis(p.getByTestId('setup-two-factor')).waitFor({ timeout: 10000 });
  step('A recovery code got them in and turned two-factor off, ready to set up again');

  console.log(errs.length ? 'ERRORS:\n' + errs.join('\n') : 'No page errors');
  await browser.close();
})().catch((e) => {
  console.error('FAILED:', e.message.split('\n')[0]);
  console.log(errs.join('\n'));
  process.exit(1);
});
