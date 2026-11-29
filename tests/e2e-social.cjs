// Browser test: "Continue with Apple / Google". The buttons only show when the
// providers are switched on (pretended here; real keys aren't set locally), and
// send people to the sign-in service with a return address of /auth-callback.
//   node tests/e2e-social.cjs <screenshot folder>     (app on http://localhost:8081)
const { chromium } = require('playwright');
const BASE = 'http://localhost:8081', OUT = process.argv[2] || '.';
const errs = [];
const step = (s) => console.log('✓', s);

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
  const p = await ctx.newPage();
  p.on('pageerror', (e) => errs.push(e.message));

  await p.goto(BASE + '/sign-in', { waitUntil: 'networkidle' });
  await p.getByTestId('email').waitFor();
  if (await p.getByTestId('social-sign-in').count()) throw new Error('buttons showed with no providers set up');
  step('No Apple/Google buttons while they are not set up');

  // Pretend both are switched on.
  await p.route('**/auth/v1/settings', async (route) => {
    const res = await route.fetch();
    const json = await res.json();
    json.external = { ...json.external, apple: true, google: true };
    await route.fulfill({ response: res, json });
  });
  const opened = [];
  await p.route('**/auth/v1/authorize**', (route) => {
    opened.push(new URL(route.request().url()));
    route.fulfill({ status: 200, contentType: 'text/html', body: '<p>Provider sign-in page</p>' });
  });
  await p.goto(BASE + '/sign-in', { waitUntil: 'networkidle' });
  await p.getByTestId('continue-google').waitFor({ timeout: 10000 });
  await p.getByTestId('continue-apple').waitFor();
  await p.screenshot({ path: `${OUT}/social-buttons.png` });
  step('Both buttons show when switched on');

  for (const provider of ['google', 'apple']) {
    await p.goto(BASE + '/sign-in', { waitUntil: 'networkidle' });
    await p.getByTestId(`continue-${provider}`).click();
    await p.getByText('Provider sign-in page').waitFor({ timeout: 10000 });
    const u = opened.at(-1);
    if (u.searchParams.get('provider') !== provider) throw new Error(`wrong provider ${u}`);
    if (u.searchParams.get('redirect_to') !== `${BASE}/auth-callback`) throw new Error(`wrong return address ${u.searchParams.get('redirect_to')}`);
    if (!u.searchParams.get('code_challenge')) throw new Error('no PKCE code challenge');
    step(`Continue with ${provider === 'google' ? 'Google' : 'Apple'} goes to the sign-in service, returning to /auth-callback (secure code flow)`);
  }

  await p.goto(BASE + '/auth-callback?error=access_denied&error_description=The%20user%20cancelled', { waitUntil: 'networkidle' });
  await p.getByText("Sign-in didn't finish: The user cancelled").waitFor({ timeout: 10000 });
  step('A cancelled sign-in explains itself');

  console.log(errs.length ? 'ERRORS:\n' + errs.join('\n') : 'No page errors');
  await browser.close();
})().catch((e) => {
  console.error('FAILED:', e.message.split('\n')[0]);
  console.log(errs.join('\n'));
  process.exit(1);
});
