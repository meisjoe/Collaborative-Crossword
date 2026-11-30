// Tapping a sidebar group again (its puzzle already open), and going back and forth
// between groups, never blanks the page.
//   node tests/e2e-sidebar-repeat.cjs <screenshot path>
const { chromium } = require('/opt/node22/lib/node_modules/playwright');
const { execSync } = require('child_process');
const { createClient } = require('@supabase/supabase-js');
const BASE=process.env.BASE || 'http://localhost:8081', run=Date.now().toString(36);
const status = JSON.parse(execSync('npx supabase status -o json', { encoding: 'utf8', stdio: ['ignore','pipe','ignore'] }));
(async () => {
  const mk = async (n) => { const c = createClient(status.API_URL, status.ANON_KEY, { auth: { persistSession: false } });
    const { data } = await c.auth.signUp({ email: `${n}-${run}@example.com`, password: 'correct-horse-battery', options: { data: { display_name: n } } }); return { c, id: data.user.id, email: `${n}-${run}@example.com` }; };
  const a = await mk('ann'), bb = await mk('bob');
  const { data: prof } = await a.c.from('profiles').select('friend_code').eq('id', a.id).single();
  await bb.c.rpc('add_friend_by_code', { code: prof.friend_code });
  const { data: g1 } = await a.c.rpc('create_group', { group_name: 'Empty one', member_ids: [bb.id] });
  const { data: g2 } = await a.c.rpc('create_group', { group_name: 'Busy one', member_ids: [bb.id] });
  const b = await chromium.launch(); const p = await (await b.newContext({ viewport: { width: 1280, height: 860 } })).newPage();
  let errors = 0; p.on('pageerror', e => { errors++; console.log('PAGEERROR', e.message); }); p.on('console', m => m.type()==='error' && console.log('CONSOLE', m.text().slice(0,300)));
  await p.goto(BASE+'/'); await p.getByTestId('email').fill(a.email); await p.getByTestId('password').fill('correct-horse-battery'); await p.getByTestId('submit').click();
  await p.getByTestId('choice-easy').waitFor({ timeout: 30000 });
  // start a game in Busy one
  await p.goto(`${BASE}/group/${g2.id}`); await p.getByTestId('choice-easy').click(); await p.getByTestId('grid').waitFor({ timeout: 20000 });
  await p.goto(BASE+'/'); await p.getByTestId('choice-easy').waitFor({ timeout: 30000 });
  for (const name of ['Busy one', 'Busy one', 'Empty one', 'Busy one', 'Busy one', 'Empty one', 'Empty one', 'Busy one']) {
    await p.getByText(name, { exact: true }).first().click(); await p.waitForTimeout(3000);
    console.log(name, '->', p.url().replace(BASE,''), '| text:', (await p.evaluate(() => document.body.innerText)).slice(0, 80).replace(/\n/g,' / '));
  }
  if (process.argv[2]) await p.screenshot({ path: process.argv[2] });
  if (errors) { console.log('FAILED'); process.exit(1); } console.log('No page errors');
  await b.close();
})();
