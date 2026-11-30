// Multi-word answers: the clue bar shows "2 words" to the left of the points.
//   node tests/e2e-word-count.cjs <screenshot folder>
const { chromium } = require('playwright');
const { execSync } = require('child_process');
const { createClient } = require('@supabase/supabase-js');
const BASE = process.env.BASE || 'http://localhost:8081', OUT = process.argv[2] || '.';
const run = Date.now().toString(36);
const status = JSON.parse(execSync('npx supabase status -o json', { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }));
const sql = (q) => execSync(`psql "${status.DB_URL}" -tA -v ON_ERROR_STOP=1`, { input: q, encoding: 'utf8' }).trim();
const errs = [];

(async () => {
  const c = createClient(status.API_URL, status.ANON_KEY, { auth: { persistSession: false } });
  const email = `words-${run}@example.com`;
  await c.auth.signUp({ email, password: 'correct-horse-battery', options: { data: { display_name: 'Wendy' } } });
  const [puzzleId, number] = sql(`select p.id || '|' || (c->>'number') from puzzles p, jsonb_array_elements(p.clues->'across') c
    where p.published and p.size = 15 and (c->>'words')::int > 1 limit 1`).split('|');
  const { data: g, error } = await c.rpc('start_game', { want_puzzle: puzzleId });
  if (error) throw error;

  const b = await chromium.launch();
  for (const [label, viewport] of [['phone', { width: 390, height: 844 }], ['desktop', { width: 1280, height: 860 }]]) {
    const p = await (await b.newContext({ viewport, deviceScaleFactor: 2 })).newPage();
    p.on('pageerror', (e) => errs.push(e.message));
    await p.goto(BASE + '/', { waitUntil: 'load' });
    await p.getByTestId('email').fill(email); await p.getByTestId('password').fill('correct-horse-battery'); await p.getByTestId('submit').click();
    await p.getByTestId('choice-easy').waitFor({ timeout: 30000 });
    await p.goto(`${BASE}/game/${g.id}`, { waitUntil: 'load' });
    await p.getByTestId('grid').filter({ visible: true }).first().waitFor({ timeout: 20000 });
    // Step to the phrase clue with the clue bar's arrows.
    for (let i = 0; i < 80; i++) {
      if ((await p.getByTestId('clue-bar').innerText()).startsWith(`${number}A`)) break;
      await p.getByLabel('Next clue').click();
    }
    await p.getByTestId('word-count').waitFor({ timeout: 5000 });
    console.log(`${label}: "${(await p.getByTestId('clue-row').innerText()).replace(/\n/g, ' | ')}"`);
    await p.getByTestId('clue-row').screenshot({ path: `${OUT}/word-count-${label}.png` });
    // A one-word answer has no count.
    await p.getByLabel('Next clue').click();
    console.log(`  next clue has a count: ${await p.getByTestId('word-count').count() > 0}`);
  }
  console.log(errs.length ? 'ERRORS:\n' + errs.join('\n') : 'No page errors');
  await b.close();
})().catch((e) => { console.error('FAILED', e.message.split('\n')[0]); console.log(errs.join('\n')); process.exit(1); });
