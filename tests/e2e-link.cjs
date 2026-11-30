// Connect Google / Apple to an account (Me > Account). Google and Apple aren't
// set up locally, so their side is faked: the auth server's settings say they're
// on, and the "go to Google" step comes straight back.
const { chromium } = require('playwright');
const BASE = process.env.BASE || 'http://localhost:8081', OUT = process.argv[2];
const run = Date.now().toString(36);
const errs = [];

(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
  const p = await ctx.newPage();
  p.on('pageerror', (e) => errs.push(e.message));
  const out = [];
  await p.route('**/auth/v1/settings', async (route) => {
    const res = await route.fetch();
    const body = await res.json();
    body.external = { ...body.external, google: true, apple: true };
    await route.fulfill({ response: res, json: body });
  });
  let asked = '';
  await p.route('**/auth/v1/user/identities/authorize**', async (route) => {
    asked = new URL(route.request().url()).searchParams.get('provider');
    await route.fulfill({ json: { url: `${BASE}/auth-callback?linked=${asked}` } });
  });

  await p.goto(BASE + '/', { waitUntil: 'load' });
  await p.getByTestId('switch-mode').click(); await p.getByTestId('name').fill('Linker'); await p.getByTestId('email').fill(`link-${run}@example.com`);
  await p.getByTestId('password').fill('correct-horse-battery'); await p.getByTestId('submit').click();
  await p.getByText('New puzzle').waitFor({ timeout: 30000 });
  await p.getByText('Me', { exact: true }).filter({ visible: true }).first().click();
  await p.getByTestId('link-google').waitFor({ timeout: 20000 });
  out.push(`Me shows: ${await p.getByTestId('sign-in-methods').innerText()}`.replace(/\n/g, ' | '));
  await p.getByTestId('sign-in-methods').screenshot({ path: `${OUT}/link-methods.png` });

  await p.getByTestId('link-google').click();
  await p.waitForURL(/\/me$/, { timeout: 20000 });
  out.push(`Connect Google asked the server for provider "${asked}" and came back to ${p.url().replace(BASE, '')}`);

  await p.waitForTimeout(1500);
  await p.goto(`${BASE}/auth-callback?linked=google&error_description=Identity+is+already+linked+to+another+user`, { waitUntil: 'load' }).catch(() => {});
  await p.getByTestId('callback-error').waitFor({ timeout: 20000 });
  out.push(`Google account already used elsewhere: "${await p.getByTestId('callback-error').innerText()}"`);
  await p.screenshot({ path: `${OUT}/link-error.png` });

  console.log(out.join('\n'));
  console.log(errs.length ? 'ERRORS:\n' + errs.join('\n') : 'No page errors');
  await b.close();
})().catch((e) => { console.error('FAILED', e.message.split('\n')[0]); console.log(errs.join('\n')); process.exit(1); });
