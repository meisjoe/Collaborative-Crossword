// Browser test: an admin answers support, looks at an account's usage, gives
// free access, bans and unbans.
//   node tests/e2e-admin.cjs <screenshot folder>     (app on http://localhost:8081)
const { chromium } = require('playwright');
const { execSync } = require('child_process');
const path = require('path');
const BASE = 'http://localhost:8081', OUT = process.argv[2] || '.';
const run = Date.now().toString(36).slice(-5);
const errs = [];
const step = (s) => console.log('✓', s);
const vis = (loc) => loc.filter({ visible: true }).first();
const PASSWORD = 'correct-horse-battery';
const email = (name) => `${name.toLowerCase()}-admin-${run}@example.com`;

async function newUser(browser, name, viewport) {
  const ctx = await browser.newContext({ viewport, deviceScaleFactor: 2 });
  const p = await ctx.newPage();
  p.on('pageerror', (e) => errs.push(`${name} ${e.message}`));
  p.on('dialog', (d) => d.accept());
  await p.goto(BASE + '/', { waitUntil: 'networkidle' });
  await p.getByTestId('switch-mode').click(); await p.getByTestId('name').fill(`${name} ${run}`);
  await p.getByTestId('email').fill(email(name));
  await p.getByTestId('password').fill(PASSWORD);
  await p.getByTestId('submit').click();
  await p.getByText('New puzzle').waitFor({ timeout: 20000 });
  return p;
}
async function signIn(p, name) {
  await p.goto(BASE + '/', { waitUntil: 'networkidle' });
  await p.getByTestId('email').fill(email(name));
  await p.getByTestId('password').fill(PASSWORD);
  await p.getByTestId('submit').click();
}

(async () => {
  const browser = await chromium.launch();
  const boss = await newUser(browser, 'Boss', { width: 1280, height: 900 });
  const pat = await newUser(browser, 'Pat', { width: 390, height: 844 });
  execSync(`node scripts/make-admin.mjs ${email('Boss')}`, { cwd: path.resolve(__dirname, '..'), stdio: 'pipe' });
  step('Boss made an admin from the command line');

  // Pat has no Admin button; plays a puzzle, then writes to support.
  await pat.getByText('Me', { exact: true }).filter({ visible: true }).first().click();
  await vis(pat.getByTestId('contact-support')).waitFor();
  if (await pat.getByTestId('open-admin').count()) throw new Error('Pat should not see Admin');
  await pat.goto(BASE + '/', { waitUntil: 'networkidle' });
  await vis(pat.getByTestId('choice-easy')).click();
  await pat.getByTestId('grid').filter({ visible: true }).first().waitFor({ timeout: 20000 });
  await pat.goto(BASE + '/support', { waitUntil: 'networkidle' });
  await pat.getByTestId('support-subject').fill('Puzzle froze');
  await pat.getByTestId('support-body').fill('My grid stopped saving letters 😕');
  await pat.getByTestId('support-send').click();
  await vis(pat.getByText('My grid stopped saving letters 😕')).waitFor({ timeout: 10000 });
  step('Pat played a puzzle and wrote to support');

  // Boss: Admin from the Me tab. Admin tools need two-factor first.
  const { totp } = await import('./totp.mjs');
  await boss.reload({ waitUntil: 'networkidle' });
  await boss.goto(BASE + '/me', { waitUntil: 'networkidle' }); // (wide windows have no Me tab: it's in the account menu)
  await vis(boss.getByTestId('open-admin')).click();
  await vis(boss.getByTestId('admin-setup-two-factor')).click();
  await vis(boss.getByTestId('setup-two-factor')).click();
  const secret = (await vis(boss.getByTestId('totp-secret')).textContent()).trim();
  await vis(boss.getByTestId('setup-code')).fill(totp(secret));
  await vis(boss.getByTestId('setup-confirm')).click();
  await vis(boss.getByTestId('codes-saved')).click();
  step('Admin had to turn on two-factor before using admin tools');
  await boss.goto(BASE + '/admin', { waitUntil: 'networkidle' });
  await vis(boss.getByTestId('stat-started')).waitFor({ timeout: 15000 });
  await vis(boss.getByTestId('admin-search')).fill(email('Pat')); // (lots of test accounts: search)
  await vis(boss.getByTestId(`admin-user-${email('Pat')}`)).waitFor({ timeout: 10000 });
  step('Boss sees totals and Pat in the account list');
  await boss.screenshot({ path: `${OUT}/admin-home.png`, fullPage: true });

  await vis(boss.getByTestId('admin-inbox')).click();
  await vis(boss.getByText('Puzzle froze')).click();
  await vis(boss.getByTestId('support-reply')).fill('Sorry about that! Fixed now, and here are 30 free days.');
  await vis(boss.getByTestId('support-reply-send')).click();
  await vis(pat.getByText('Sorry about that! Fixed now, and here are 30 free days.')).waitFor({ timeout: 15000 });
  step('Boss replied as Support and Pat saw it live');
  await pat.screenshot({ path: `${OUT}/admin-pat-thread.png` });
  await vis(boss.getByTestId('ticket-close')).click();
  await vis(boss.getByTestId('ticket-reopen')).waitFor();

  // Pat's account: usage today, then 30 free days.
  await vis(boss.getByTestId('ticket-account')).click();
  await vis(boss.getByTestId('admin-plan')).waitFor({ timeout: 10000 });
  const today = await vis(boss.getByTestId('usage-0')).textContent();
  if (!/^Today1/.test(today.replace(/\s/g, ''))) throw new Error(`expected 1 started today, got "${today}"`);
  step('Usage shows Pat started 1 puzzle today');
  // Change Pat's name.
  await vis(boss.getByTestId('admin-new-name')).fill('Pat the Puzzler');
  await vis(boss.getByTestId('admin-rename')).click();
  await vis(boss.getByText('Changed name from', { exact: false })).waitFor({ timeout: 10000 });
  await boss.screenshot({ path: `${OUT}/admin-rename.png` });
  await pat.goto(BASE + '/me', { waitUntil: 'networkidle' });
  await vis(pat.getByTestId('me-name').getByText('Pat the Puzzler')).waitFor({ timeout: 10000 });
  step(`Boss renamed Pat; history says "${(await vis(boss.getByText('Changed name from', { exact: false })).textContent()).trim()}"`);
  await vis(boss.getByTestId('access-note')).fill('Grid saving bug');
  await vis(boss.getByTestId('give-access')).click();
  await vis(boss.getByText(/Free access until/)).waitFor({ timeout: 10000 });
  await pat.goto(BASE + '/me', { waitUntil: 'networkidle' });
  await vis(pat.getByText(/Unlimited puzzles until .* \(free\)/)).waitFor({ timeout: 10000 });
  step('Boss gave 30 free days; Pat\'s plan shows unlimited puzzles');
  await boss.screenshot({ path: `${OUT}/admin-account.png`, fullPage: true });

  // Ban: Pat is signed out and can't sign back in.
  await vis(boss.getByTestId('ban-reason')).fill('Testing bans');
  await vis(boss.getByTestId('ban')).click();
  await vis(boss.getByTestId('banned-banner')).waitFor({ timeout: 10000 });
  await pat.reload({ waitUntil: 'networkidle' });
  await vis(pat.getByText('This account has been suspended.')).waitFor({ timeout: 15000 });
  step('Banned: Pat was signed out and told the account is suspended');
  await signIn(pat, 'Pat');
  await vis(pat.getByText('This account has been suspended.')).waitFor({ timeout: 10000 });
  step('Pat can\'t sign back in');
  await pat.screenshot({ path: `${OUT}/admin-pat-suspended.png` });

  await vis(boss.getByTestId('unban')).click();
  await vis(boss.getByTestId('ban')).waitFor({ timeout: 10000 });
  await signIn(pat, 'Pat');
  await pat.getByText('New puzzle').waitFor({ timeout: 20000 });
  step('Unbanned: Pat signs in again');

  // Excluded words: add one, see it listed, allow it again.
  await boss.goto(BASE + '/admin', { waitUntil: 'networkidle' });
  await vis(boss.getByTestId('admin-words')).click();
  await vis(boss.getByTestId('excluded-SMUT')).waitFor({ timeout: 10000 });
  const word = `ZQX${run.replace(/[^a-z]/g, '').toUpperCase().slice(0, 3)}`;
  await vis(boss.getByTestId('exclude-word')).fill(word.toLowerCase());
  await vis(boss.getByTestId('exclude-reason')).fill('Testing the list');
  await vis(boss.getByTestId('word-usage')).waitFor({ timeout: 10000 });
  await vis(boss.getByTestId('exclude-add')).click();
  await vis(boss.getByTestId(`excluded-${word}`)).waitFor({ timeout: 10000 });
  await boss.screenshot({ path: `${OUT}/admin-words.png`, fullPage: true });
  await vis(boss.getByTestId(`allow-${word}`)).click();
  await boss.getByTestId(`excluded-${word}`).waitFor({ state: 'detached', timeout: 10000 });
  step('Admin excluded a word, saw it listed, and allowed it again');

  console.log(errs.length ? 'ERRORS:\n' + errs.join('\n') : 'No page errors');
  await browser.close();
})().catch((e) => {
  console.error('FAILED:', e.message.split('\n').slice(0, 4).join(' / '));
  console.log(errs.join('\n'));
  process.exit(1);
});
