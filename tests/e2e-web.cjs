const { chromium } = require('playwright');
const BASE = 'http://localhost:8081';
const OUT = process.argv[2];
const run = Date.now().toString(36);
const errs = [];
async function newUser(browser, name, viewport) {
  const ctx = await browser.newContext({ viewport, deviceScaleFactor: 2 });
  const p = await ctx.newPage();
  // The server refusing a start past the free limit is expected (it opens the paywall).
  p.on('response', async r => {
    if (r.status() < 400 || r.status() === 401) return;
    if (r.url().includes('/rpc/start_game') && /daily_limit_reached/.test(await r.text().catch(() => ''))) return;
    errs.push(`${name} HTTP ${r.status()} ${r.url().replace(/\?.*/, '')}`);
  });
  p.on('pageerror', e => errs.push(`${name} PAGEERROR ${e.message}`));
  p.on('console', m => { if (m.type() === 'error' && !/401|Unauthorized|status of 400/.test(m.text())) errs.push(`${name}: ${m.text()}`); });
  await p.goto(BASE + '/', { waitUntil: 'networkidle' });
  await p.getByTestId('switch-mode').click(); await p.getByTestId('name').fill(name);
  await p.getByTestId('email').fill(`${name.toLowerCase()}-${run}@example.com`);
  await p.getByTestId('password').fill('correct-horse-battery');
  await p.getByTestId('submit').click();
  await p.getByText('New puzzle').waitFor({ timeout: 20000 });
  return p;
}
const step = (s) => console.log('✓', s);
const vis = (loc) => loc.filter({ visible: true }).first();
(async () => {
  const browser = await chromium.launch();
  const alice = await newUser(browser, 'Alice', { width: 1280, height: 860 });
  step('Alice signed up');
  const bob = await newUser(browser, 'Bob', { width: 390, height: 844 });
  step('Bob signed up (phone-size screen)');

  // Alice's friend link
  await alice.getByText('Friends', { exact: true }).filter({ visible: true }).first().click();
  const link = await alice.getByText(/\/f\/[A-Z0-9]{8}/).textContent();
  step('Alice friend link: ' + link);
  await alice.screenshot({ path: `${OUT}/1-friends.png` });

  // Bob opens it
  await bob.goto(link, { waitUntil: 'networkidle' });
  await bob.getByText('You and Alice are friends').waitFor();
  step('Bob opened link -> friends');

  // Alice makes a group with Bob
  await alice.goto(BASE + '/new-group', { waitUntil: 'networkidle' });
  await alice.getByTestId('group-name').fill('Sunday Solvers');
  await alice.getByRole('checkbox', { name: /Bob/ }).or(alice.getByText('Bob', { exact: true })).first().click();
  await alice.getByTestId('create-group').click();
  await alice.getByText('Start a group puzzle').waitFor();
  const groupUrl = alice.url();
  step('Group created: ' + groupUrl);

  // Alice starts a 5x5 easy group puzzle
  await vis(alice.getByTestId('choice-easy')).click();
  await alice.getByTestId('grid').waitFor({ timeout: 20000 });
  const gameUrl = alice.url();
  step('Alice started group puzzle: ' + gameUrl);

  // Bob goes to the group, joins the puzzle
  await bob.goto(groupUrl, { waitUntil: 'networkidle' });
  await bob.getByText('Join in').first().click();
  await bob.getByTestId('grid').waitFor({ timeout: 20000 });
  step('Bob joined the puzzle');

  // Alice types with her physical keyboard; Bob should see letters live
  await alice.getByTestId('grid').click({ position: { x: 5, y: 5 } }).catch(() => {});
  await alice.keyboard.type('ABC', { delay: 120 });
  await bob.waitForFunction(() => {
    const cells = [...document.querySelectorAll('[data-testid^="cell-"]')];
    return cells.filter(c => /[A-Z]/.test(c.textContent)).length >= 3;
  }, null, { timeout: 10000 });
  step('Bob sees Alice\'s letters live');

  // Bob types on the on-screen keyboard
  await bob.getByTestId('key-Z').click();
  await alice.waitForFunction(() => [...document.querySelectorAll('[data-testid^="cell-"]')].some(c => c.textContent.includes('Z')), null, { timeout: 10000 });
  step('Alice sees Bob\'s on-screen-keyboard letter live');

  // Chat: Alice (wide) uses the side panel; Bob opens chat
  await alice.getByTestId('chat-input').filter({ visible: true }).fill('Got 1-Across?');
  await alice.getByTestId('chat-send').filter({ visible: true }).click();
  await bob.getByTestId('toggle-chat').click();
  await bob.getByText('Got 1-Across?').filter({ visible: true }).waitFor({ timeout: 10000 });
  await bob.getByTestId('chat-input').filter({ visible: true }).fill('Working on it!');
  await bob.getByTestId('chat-send').filter({ visible: true }).click();
  await alice.getByText('Working on it!').filter({ visible: true }).first().waitFor({ timeout: 10000 });
  step('Chat works both ways');
  await bob.screenshot({ path: `${OUT}/3-bob-chat.png` });
  await bob.getByTestId('toggle-chat').click();
  await bob.waitForTimeout(800);
  await alice.waitForTimeout(800);
  await alice.screenshot({ path: `${OUT}/2-alice-game.png` });
  await bob.screenshot({ path: `${OUT}/4-bob-game.png` });

  // Bob uses free puzzles: 3 solo starts, then the paywall
  for (let i = 0; i < 4; i++) {
    await bob.goto(BASE + '/', { waitUntil: 'networkidle' });
    await vis(bob.getByTestId('choice-hard')).click();
    await bob.waitForURL(/\/(game|paywall)/, { timeout: 15000 });
    if (bob.url().includes('paywall')) { step(`Paywall after ${i} solo starts (joining Alice's game was free)`); break; }
  }
  await bob.getByText("That's today's free puzzles").waitFor();
  await bob.screenshot({ path: `${OUT}/5-paywall.png` });

  // Ownership: Alice hands the group to Bob
  await alice.goto(groupUrl + '/settings', { waitUntil: 'networkidle' }); // members live in group settings now
  alice.on('dialog', d => d.accept());
  await alice.getByText('Make owner').click();
  await alice.getByText(/Bob manages this group/).waitFor({ timeout: 10000 });
  step('Alice handed ownership to Bob');
  await alice.screenshot({ path: `${OUT}/6-members.png` });

  console.log(errs.length ? 'ERRORS:\n' + errs.join('\n') : 'No page errors');
  await browser.close();
})().catch(async e => { console.error('FAILED:', e.message); console.log(errs.join('\n')); process.exit(1); });
