// Browser test: links can't be sent in group chat; emojis can.
//   node tests/e2e-chat-safety.cjs <screenshot folder>     (app on http://localhost:8081)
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
  await p.getByTestId('email').fill(`${name.toLowerCase()}-chat-${run}-${Date.now()}@example.com`);
  await p.getByTestId('password').fill('correct-horse-battery');
  await p.getByTestId('submit').click();
  await p.getByText('New puzzle').waitFor({ timeout: 20000 });
  return p;
}

(async () => {
  const browser = await chromium.launch();
  const alice = await newUser(browser, 'Alice', { width: 1280, height: 860 });
  const bob = await newUser(browser, 'Bob', { width: 390, height: 844 });
  await alice.goto(BASE + '/new-group', { waitUntil: 'networkidle' });
  await alice.getByTestId('group-name').fill(`Safe ${run}`);
  await alice.getByTestId('create-group').click();
  await vis(alice.getByTestId('group-settings')).click(); // invite link lives in group settings now
  await vis(alice.getByTestId('share-invite')).click();
  const invite = await vis(alice.getByText(/\/join\/[A-Z0-9]{10}/)).textContent();
  await bob.goto(invite, { waitUntil: 'networkidle' });
  await alice.goto(alice.url().replace(/\/settings$/, ''), { waitUntil: 'networkidle' }); // back to the group (and its chat)
  await vis(bob.getByText('Chat', { exact: true })).click();

  const input = vis(bob.getByTestId('chat-input'));
  await input.fill('come play at crosswordz.com');
  await vis(bob.getByTestId('chat-send')).click();
  await vis(bob.getByText("Links aren't allowed in chat. Emojis are fine!")).waitFor({ timeout: 10000 });
  if ((await input.inputValue()) !== 'come play at crosswordz.com') throw new Error('message text was lost');
  step('A link was refused with a clear message, and the text was kept to edit');
  await bob.screenshot({ path: `${OUT}/chat-link-blocked.png` });

  await input.fill('Nice solve 🎉🧩👏');
  await vis(bob.getByTestId('chat-send')).click();
  await vis(alice.getByText('Nice solve 🎉🧩👏')).waitFor({ timeout: 10000 });
  step('An emoji message went through and Alice received it');

  console.log(errs.length ? 'ERRORS:\n' + errs.join('\n') : 'No page errors');
  await browser.close();
})().catch((e) => {
  console.error('FAILED:', e.message.split('\n')[0]);
  console.log(errs.join('\n'));
  process.exit(1);
});
