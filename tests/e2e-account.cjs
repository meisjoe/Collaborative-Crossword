// Browser test: change display name (twice in a row), password and
// email, and reset a forgotten password. Every step uses a code read from the
// local test mailbox.
//   node tests/e2e-account.cjs <screenshot folder>     (app on http://localhost:8081)
const { chromium } = require('playwright');
const BASE = 'http://localhost:8081', OUT = process.argv[2] || '.';
const run = Date.now().toString(36).slice(-5);
const errs = [];
const step = (s) => console.log('✓', s);
const vis = (loc) => loc.filter({ visible: true }).first();
let email = `acct-${run}@example.com`;
const newEmail = `acct-new-${run}@example.com`;

(async () => {
  const { latestCode, clearMail } = await import('./mail.mjs');
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
  const p = await ctx.newPage();
  p.on('pageerror', (e) => errs.push(e.message));

  async function enterCode(prefix, to) {
    await clearMail(to);
    await vis(p.getByTestId(`${prefix}-send`)).click();
    const { code } = await latestCode(to);
    await vis(p.getByTestId(`${prefix}-input`)).fill(code);
    await vis(p.getByTestId(`${prefix}-confirm`)).click();
  }
  async function signIn(addr, password) {
    await p.goto(BASE + '/', { waitUntil: 'networkidle' });
    await p.getByText('I already have an account').click();
    await p.getByTestId('email').fill(addr);
    await p.getByTestId('password').fill(password);
    await p.getByTestId('submit').click();
    await p.getByText('New puzzle').waitFor({ timeout: 20000 });
  }
  async function signOut() {
    await p.goto(BASE + '/me', { waitUntil: 'networkidle' });
    await vis(p.getByText('Sign out', { exact: true })).click();
    await p.getByTestId('email').waitFor({ timeout: 10000 });
  }

  await p.goto(BASE + '/', { waitUntil: 'networkidle' });
  await p.getByTestId('switch-mode').click(); await p.getByTestId('name').fill(`Sam ${run}`);
  await p.getByTestId('email').fill(email);
  await p.getByTestId('password').fill('first-password-1');
  await p.getByTestId('submit').click();
  await p.getByText('New puzzle').waitFor({ timeout: 20000 });

  // Display name.
  await p.goto(BASE + '/me', { waitUntil: 'networkidle' });
  await vis(p.getByTestId('change-name')).click();
  await vis(p.getByTestId('new-name')).fill('Sam Rivera');
  await vis(p.getByTestId('account-continue')).click();
  await p.screenshot({ path: `${OUT}/account-confirm.png` });
  await enterCode('confirm-code', email);
  await vis(p.getByTestId('account-done')).waitFor({ timeout: 10000 });
  await p.goto(BASE + '/me', { waitUntil: 'networkidle' });
  await vis(p.getByTestId('me-name').getByText('Sam Rivera')).waitFor({ timeout: 10000 });
  step('Name changed after confirming an emailed code');
  await vis(p.getByTestId('change-name')).click();
  await vis(p.getByTestId('new-name')).fill('Sam R.');
  await vis(p.getByTestId('account-continue')).click();
  await enterCode('confirm-code', email);
  await vis(p.getByTestId('account-done')).waitFor({ timeout: 10000 });
  step('Changed the name again straight away (no waiting period)');

  // Password.
  await p.goto(BASE + '/account?change=password', { waitUntil: 'networkidle' });
  await vis(p.getByTestId('new-password')).fill('second-password-2');
  await vis(p.getByTestId('new-password-again')).fill('second-password-2');
  await vis(p.getByTestId('account-continue')).click();
  await enterCode('confirm-code', email);
  await vis(p.getByTestId('account-done')).waitFor({ timeout: 10000 });
  await signOut();
  await signIn(email, 'second-password-2');
  step('Password changed after confirming a code; signed in with the new one');

  // Forgot password.
  await signOut();
  await p.getByText('I already have an account').click();
  await vis(p.getByTestId('forgot-password')).click();
  await vis(p.getByTestId('reset-email')).fill(email);
  await vis(p.getByTestId('reset-continue')).click();
  await enterCode('reset-code', email);
  await vis(p.getByTestId('reset-password')).fill('third-password-3');
  await vis(p.getByTestId('reset-password-again')).fill('third-password-3');
  await p.screenshot({ path: `${OUT}/account-reset.png` });
  await vis(p.getByTestId('reset-save')).click();
  await p.getByText('New puzzle').waitFor({ timeout: 20000 });
  await signOut();
  await signIn(email, 'third-password-3');
  step('Forgot password: code by email, new password, signed in');

  // Email: a code to the current address, then one to the new address.
  await p.goto(BASE + '/account?change=email', { waitUntil: 'networkidle' });
  await vis(p.getByTestId('new-email')).fill(newEmail);
  await vis(p.getByTestId('account-continue')).click();
  await clearMail(newEmail);
  await enterCode('confirm-code', email);
  const { code } = await latestCode(newEmail);
  await vis(p.getByTestId('new-email-code-input')).fill(code);
  await vis(p.getByTestId('new-email-code-confirm')).click();
  await vis(p.getByTestId('account-done')).waitFor({ timeout: 10000 });
  await p.goto(BASE + '/me', { waitUntil: 'networkidle' });
  await vis(p.getByTestId('me-email').getByText(newEmail)).waitFor({ timeout: 10000 });
  await signOut();
  await signIn(newEmail, 'third-password-3');
  step('Email changed after codes to both addresses; signed in with the new email');
  await p.goto(BASE + '/me', { waitUntil: 'networkidle' });
  await p.screenshot({ path: `${OUT}/account-me.png` });

  console.log(errs.length ? 'ERRORS:\n' + errs.join('\n') : 'No page errors');
  await browser.close();
})().catch((e) => {
  console.error('FAILED:', e.message.split('\n')[0]);
  console.log(errs.join('\n'));
  process.exit(1);
});
