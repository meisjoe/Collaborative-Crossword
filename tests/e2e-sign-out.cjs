// Sign out (this device only) and "Sign out of all other devices".
const { chromium } = require('playwright');
const { execSync } = require('child_process');
const { createClient } = require('@supabase/supabase-js');
const BASE = process.env.BASE || 'http://localhost:8081';
const run = Date.now().toString(36);
const errs = [];
const status = JSON.parse(execSync('npx supabase status -o json', { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }));
const sql = (q) => execSync(`psql "${status.DB_URL}" -tA -v ON_ERROR_STOP=1`, { input: q, encoding: 'utf8' }).trim();
const PASSWORD = 'correct-horse-battery';

(async () => {
  const anon = createClient(status.API_URL, status.ANON_KEY, { auth: { persistSession: false } });
  const email = `so-${run}@example.com`;
  const { data, error } = await anon.auth.signUp({ email, password: PASSWORD, options: { data: { display_name: 'Sol' } } });
  if (error) throw error;
  const uid = data.user.id;
  sql(`delete from auth.sessions where user_id = '${uid}'`);
  const sessions = () => Number(sql(`select count(*) from auth.sessions s where s.user_id = '${uid}'
    and exists (select 1 from auth.refresh_tokens r where r.session_id = s.id and not r.revoked)`));

  const b = await chromium.launch();
  const device = async (label) => {
    const ctx = await b.newContext({ viewport: { width: 390, height: 844 } });
    const p = await ctx.newPage();
    p.on('pageerror', (e) => errs.push(`${label}: ${e.message}`));
    p.on('dialog', (d) => d.accept());
    await p.goto(BASE + '/', { waitUntil: 'load' });
    await p.getByTestId('email').fill(email);
    await p.getByTestId('password').fill(PASSWORD);
    await p.getByTestId('submit').click();
    await p.getByText('New puzzle').waitFor({ timeout: 30000 });
    return p;
  };
  const out = [];
  const phone = await device('phone'), laptop = await device('laptop'), tablet = await device('tablet');
  out.push(`signed in on 3 devices: ${sessions()} active sessions`);

  await tablet.getByText('Me', { exact: true }).filter({ visible: true }).first().click();
  await tablet.getByTestId('sign-out').click();
  await tablet.getByTestId('submit').waitFor({ timeout: 20000 });
  out.push(`after "Sign out" on the tablet: ${sessions()} active sessions (tablet is on the sign-in screen)`);

  await phone.getByText('Me', { exact: true }).filter({ visible: true }).first().click();
  await phone.getByTestId('sign-out-others').click();
  await phone.getByTestId('sign-out-note').waitFor({ timeout: 20000 });
  out.push(`after "Sign out of all other devices" on the phone: ${sessions()} active session; phone says "${await phone.getByTestId('sign-out-note').innerText()}"`);
  const phoneStill = await phone.getByTestId('sign-out').isVisible();
  out.push(`phone still signed in: ${phoneStill}`);

  console.log(out.join('\n'));
  console.log(errs.length ? 'ERRORS:\n' + errs.join('\n') : 'No page errors');
  await b.close();
})().catch((e) => { console.error('FAILED', e.message.split('\n')[0]); console.log(errs.join('\n')); process.exit(1); });
