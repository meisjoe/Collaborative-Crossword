// Groups tab: most recent activity first by default, an A–Z option that is
// remembered, a search box, and "New group" as a round + bubble.
//   node tests/e2e-group-sort.cjs <screenshot folder>
const { chromium, devices } = require('playwright');
const { execSync } = require('child_process');
const { createClient } = require('@supabase/supabase-js');
const BASE = process.env.BASE || 'http://localhost:8081', OUT = process.argv[2] || '.';
const run = Date.now().toString(36);
const status = JSON.parse(execSync('npx supabase status -o json', { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }));
const sql = (q) => execSync(`psql "${status.DB_URL}" -tA -v ON_ERROR_STOP=1`, { input: q, encoding: 'utf8' }).trim();
const errs = [];
const vis = (l) => l.filter({ visible: true }).first();

(async () => {
  const c = createClient(status.API_URL, status.ANON_KEY, { auth: { persistSession: false } });
  const email = `sort-${run}@example.com`;
  const { data: u } = await c.auth.signUp({ email, password: 'correct-horse-battery', options: { data: { display_name: 'Rae' } } });
  // Made in this order, a day apart: Bravo, Charlie, Alpha.
  const ids = {};
  for (const [i, name] of ['Bravo', 'Charlie', 'Alpha'].entries()) {
    const { data: g } = await c.rpc('create_group', { group_name: `${name} club` });
    ids[name] = g.id;
    sql(`update groups set created_at = now() - interval '${3 - i} days' where id = '${g.id}';
         update group_members set joined_at = now() - interval '${3 - i} days' where group_id = '${g.id}'`);
  }
  // A chat message in Charlie just now puts it on top.
  sql(`insert into messages (group_id, user_id, body) values ('${ids.Charlie}', '${u.user.id}', 'Anyone up for a puzzle?')`);

  const b = await chromium.launch();
  const { defaultBrowserType, ...iphone } = devices['iPhone 13'];
  const p = await (await b.newContext(iphone)).newPage();
  p.on('pageerror', (e) => errs.push(e.message));
  await p.goto(BASE + '/', { waitUntil: 'load' });
  await p.getByTestId('email').fill(email); await p.getByTestId('password').fill('correct-horse-battery'); await p.getByTestId('submit').click();
  await p.waitForTimeout(2500);
  await p.goto(BASE + '/groups', { waitUntil: 'load' });
  await vis(p.getByTestId('group-search')).waitFor({ timeout: 20000 });
  await p.waitForTimeout(1000);
  const order = () => p.locator('[data-testid^="group-"]:visible').evaluateAll((els, ids) =>
    els.map((e) => Object.keys(ids).find((k) => e.dataset.testid === `group-${ids[k]}`)).filter(Boolean), ids);

  let o = await order();
  if (o.join() !== 'Charlie,Alpha,Bravo') throw new Error(`recent order: ${o}`);
  console.log(`✓ default order is most recent activity: ${o.join(', ')}`);
  if (!(await vis(p.getByText(/active just now/)).isVisible())) throw new Error('no "active just now" line');
  await vis(p.getByTestId('group-search')).locator('xpath=ancestor::*[4]').screenshot({ path: `${OUT}/groups-recent.png` });

  await vis(p.getByTestId('group-sort-az')).click();
  o = await order();
  if (o.join() !== 'Alpha,Bravo,Charlie') throw new Error(`A–Z order: ${o}`);
  console.log(`✓ A–Z: ${o.join(', ')}`);
  await p.reload({ waitUntil: 'load' });
  await vis(p.getByTestId('group-search')).waitFor({ timeout: 20000 });
  await p.waitForTimeout(1000);
  o = await order();
  if (o.join() !== 'Alpha,Bravo,Charlie') throw new Error(`A–Z not remembered: ${o}`);
  console.log('✓ A–Z is remembered after reopening');

  await vis(p.getByTestId('group-search')).fill('char');
  o = await order();
  if (o.join() !== 'Charlie') throw new Error(`search: ${o}`);
  await vis(p.getByTestId('group-search')).fill('zzz');
  if (!(await vis(p.getByText(/No groups match/)).isVisible())) throw new Error('no empty-search message');
  await vis(p.getByTestId('group-search-clear')).click();
  if ((await order()).length !== 3) throw new Error('clear did not bring groups back');
  console.log('✓ search narrows the list, says when nothing matches, and clears');

  await vis(p.getByTestId('new-group')).click();
  await p.waitForURL(/new-group/, { timeout: 10000 });
  console.log('✓ the + bubble opens New group');

  console.log(errs.length ? 'ERRORS:\n' + errs.join('\n') : 'No page errors');
  await b.close();
  if (errs.length) throw new Error('page errors');
})().catch((e) => { console.error('FAILED', e.message.split('\n')[0]); process.exitCode = 1; })
  .finally(() => process.exit(process.exitCode ?? 0));
