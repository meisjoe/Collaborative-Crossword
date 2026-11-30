// Browser test: suggestions from a shared group, a friend request, and accepting it.
//   node tests/e2e-friend-requests.cjs <screenshot folder>     (app on http://localhost:8081)
const { chromium } = require('playwright');
const BASE = 'http://localhost:8081', OUT = process.argv[2] || '.';
const run = Date.now().toString(36).slice(-4);
const errs = [];
const step = (s) => console.log('✓', s);
const vis = (loc) => loc.filter({ visible: true }).first();

async function newUser(browser, name, viewport) {
  const ctx = await browser.newContext({ viewport, deviceScaleFactor: 2 });
  const p = await ctx.newPage();
  p.on('pageerror', (e) => errs.push(`${name} ${e.message}`));
  await p.goto(BASE + '/', { waitUntil: 'networkidle' });
  await p.getByTestId('switch-mode').click(); await p.getByTestId('name').fill(`${name} ${run}`);
  await p.getByTestId('email').fill(`${name.toLowerCase()}-req-${run}-${Date.now()}@example.com`);
  await p.getByTestId('password').fill('correct-horse-battery');
  await p.getByTestId('submit').click();
  await p.getByText('New puzzle').waitFor({ timeout: 20000 });
  return p;
}

(async () => {
  const browser = await chromium.launch();
  const alice = await newUser(browser, 'Alice', { width: 1280, height: 860 });
  const bob = await newUser(browser, 'Bob', { width: 390, height: 844 });

  // Alice makes a group and its invite link; Bob joins by the link (not friends).
  await alice.goto(BASE + '/new-group', { waitUntil: 'networkidle' });
  await alice.getByTestId('group-name').fill(`Book Club ${run}`);
  await alice.getByTestId('create-group').click();
  await vis(alice.getByTestId('group-settings')).click(); // invite link lives in group settings now
  await vis(alice.getByTestId('share-invite')).click();
  const invite = await vis(alice.getByText(/\/join\/[A-Z0-9]{10}/)).textContent();
  await bob.goto(invite, { waitUntil: 'networkidle' });
  await vis(bob.getByTestId('choice-easy')).waitFor({ timeout: 15000 });
  step('Bob joined Alice\'s group by invite link');

  // Bob sees Alice as a suggestion from the group and sends a request.
  await bob.goto(BASE + '/friends', { waitUntil: 'networkidle' });
  await vis(bob.getByText('People from your groups')).waitFor({ timeout: 10000 });
  await vis(bob.getByText(`In Book Club ${run}`)).waitFor();
  await vis(bob.getByTestId(`add-Alice ${run}`)).click();
  await vis(bob.getByText('Requested', { exact: true })).waitFor({ timeout: 10000 });
  step('Bob saw Alice under "People from your groups" and sent a request');
  await bob.screenshot({ path: `${OUT}/friends-bob-requested.png` });

  // Alice accepts.
  await alice.goto(BASE + '/friends', { waitUntil: 'networkidle' });
  await vis(alice.getByText('Friend requests (1)')).waitFor({ timeout: 10000 });
  await alice.screenshot({ path: `${OUT}/friends-alice-request.png` });
  await vis(alice.getByTestId(`accept-Bob ${run}`)).click();
  await vis(alice.getByText('Friends (1)')).waitFor({ timeout: 10000 });
  step('Alice saw the request and accepted it');

  await bob.goto(BASE + '/friends', { waitUntil: 'networkidle' });
  await vis(bob.getByText('Friends (1)')).waitFor({ timeout: 10000 });
  const stillSuggested = await bob.getByText('People from your groups').filter({ visible: true }).count();
  if (stillSuggested) throw new Error('Alice is still suggested after becoming friends');
  step('They are friends; Alice is no longer a suggestion');

  console.log(errs.length ? 'ERRORS:\n' + errs.join('\n') : 'No page errors');
  await browser.close();
})().catch((e) => {
  console.error('FAILED:', e.message.split('\n')[0]);
  console.log(errs.join('\n'));
  process.exit(1);
});
