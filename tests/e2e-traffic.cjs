// Network use: a solo game backs up about once a minute instead of on every
// letter, and an idle online app makes no background requests.
const { chromium } = require('playwright');
const { execSync } = require('child_process');
const BASE = process.env.BASE || 'http://localhost:8081';
const run = Date.now().toString(36);
const errs = [];
const status = JSON.parse(execSync('npx supabase status -o json', { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }));
const sql = (q) => execSync(`psql "${status.DB_URL}" -tA -v ON_ERROR_STOP=1`, { input: q, encoding: 'utf8' }).trim();

(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 1280, height: 860 } });
  const p = await ctx.newPage();
  p.on('pageerror', (e) => errs.push(e.message));
  const reqs = [];
  p.on('request', (r) => { if (r.url().includes(':54321')) reqs.push({ at: Date.now(), what: r.method() + ' ' + r.url().replace(/^.*:54321/, '').replace(/\?.*/, '') }); });
  const since = (t) => reqs.filter((r) => r.at >= t).map((r) => r.what);
  const out = [];

  await p.goto(BASE + '/', { waitUntil: 'networkidle' });
  await p.getByTestId('switch-mode').click(); await p.getByTestId('name').fill('Quiet'); await p.getByTestId('email').fill(`quiet-${run}@example.com`);
  await p.getByTestId('password').fill('correct-horse-battery'); await p.getByTestId('submit').click();
  await p.getByText('New puzzle').waitFor({ timeout: 30000 });
  await p.getByTestId('choice-easy').click();
  await p.getByTestId('grid').waitFor({ timeout: 20000 });
  const gameId = p.url().split('/game/')[1];
  await p.waitForTimeout(3000);

  const t0 = Date.now();
  await p.keyboard.type('ABCDEFGHIJ', { delay: 150 });
  await p.waitForTimeout(2000);
  const typing = since(t0);
  out.push(`requests while typing 10 letters: ${typing.length} ${JSON.stringify(typing)}`);
  out.push(`letters on the server right away: ${sql(`select count(*) from game_cells where game_id = '${gameId}'`)}`);

  let onServer = '0';
  for (let i = 0; i < 75 && onServer !== '10'; i++) {
    await p.waitForTimeout(1000);
    onServer = sql(`select count(*) from game_cells where game_id = '${gameId}'`);
  }
  out.push(`letters on the server within ~1 minute: ${onServer}; requests since typing began: ${JSON.stringify(since(t0))}`);

  const t1 = Date.now();
  await p.waitForTimeout(70000);
  out.push(`requests while idle for 70s with nothing new typed: ${since(t1).length} ${JSON.stringify(since(t1))}`);

  console.log(out.join('\n'));
  console.log(errs.length ? 'ERRORS:\n' + errs.join('\n') : 'No page errors');
  await b.close();
  if (onServer !== '10' || typing.some((r) => r.includes('game_cells'))) process.exit(1);
})().catch((e) => { console.error('FAILED', e.message.split('\n')[0]); console.log(errs.join('\n')); process.exit(1); });
