// Share result: the Solved! card's Share button copies a spoiler-free result
// (level, time, who you solved with, points, a grid of coloured squares).
//   node tests/e2e-share.cjs <screenshot folder>
const { chromium } = require('playwright');
const { execSync } = require('child_process');
const { createClient } = require('@supabase/supabase-js');
const BASE = process.env.BASE || 'http://localhost:8081', OUT = process.argv[2] || '.';
const run = Date.now().toString(36);
const status = JSON.parse(execSync('npx supabase status -o json', { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }));
const sql = (q) => execSync(`psql "${status.DB_URL}" -tA -v ON_ERROR_STOP=1`, { input: q, encoding: 'utf8' }).trim();
const errs = [];
const step = (s) => console.log('✓', s);

(async () => {
  const mk = async (n) => {
    const c = createClient(status.API_URL, status.ANON_KEY, { auth: { persistSession: false } });
    const email = `${n}-${run}@example.com`;
    const { data } = await c.auth.signUp({ email, password: 'correct-horse-battery', options: { data: { display_name: n } } });
    return { c, id: data.user.id, email };
  };
  const me = await mk('fin'), friend = await mk('ned');
  const { data: prof } = await me.c.from('profiles').select('friend_code').eq('id', me.id).single();
  await friend.c.rpc('add_friend_by_code', { code: prof.friend_code });
  const { data: grp } = await me.c.rpc('create_group', { group_name: 'Sharers', member_ids: [friend.id] });
  const { data: game } = await me.c.rpc('start_game', { g: grp.id, want_size: 15, want_difficulty: 'easy' });
  const sol = sql(`select solution from puzzle_solutions where puzzle_id = '${game.puzzle_id}'`);
  const open = [...sol].map((ch, i) => (ch === '#' ? null : i)).filter((i) => i !== null);
  // The friend fills everything but the first across word, which I type.
  const mine = JSON.parse(sql(`select to_json(cells) from puzzle_words where puzzle_id = '${game.puzzle_id}' and dir = 'across' order by number limit 1`));
  const { error } = await friend.c.from('game_cells').upsert(open.filter((i) => !mine.includes(i)).map((i) => ({ game_id: game.id, idx: i, letter: sol[i] })));
  if (error) throw error;

  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, permissions: ['clipboard-read', 'clipboard-write'] });
  const p = await ctx.newPage();
  p.on('pageerror', (e) => errs.push(e.message));
  await p.goto(BASE + '/', { waitUntil: 'load' });
  await p.getByTestId('email').fill(me.email); await p.getByTestId('password').fill('correct-horse-battery'); await p.getByTestId('submit').click();
  await p.getByTestId('choice-easy').waitFor({ timeout: 30000 });
  await p.goto(`${BASE}/game/${game.id}`, { waitUntil: 'load' });
  await p.getByTestId('grid').filter({ visible: true }).first().waitFor({ timeout: 20000 });
  await p.waitForTimeout(1500);
  for (const i of mine) await p.keyboard.type(sol[i]);
  await p.getByTestId('completion').waitFor({ timeout: 15000 });
  await p.getByTestId('game-points').waitFor({ timeout: 15000 });
  await p.getByTestId('scoreboard').waitFor({ timeout: 15000 });
  await p.getByTestId('share-result').click();
  await p.getByTestId('share-note').waitFor({ timeout: 5000 });
  const text = await p.evaluate(() => navigator.clipboard.readText());
  console.log(text);
  const lines = text.split('\n');
  if (!/^🧩 \w+ 15×15 crossword$/.test(lines[0])) throw new Error('first line: ' + lines[0]);
  if (!/^Solved in \d+:\d\d with ned · \d+ pts$/.test(lines[1])) throw new Error('second line: ' + lines[1]);
  const grid = lines.slice(2, 17);
  if (grid.length !== 15 || !grid.every((r) => [...r].length === 15 && /^[⬛🟩🟨🟦]+$/u.test(r))) throw new Error('grid is not 15 rows of squares');
  if (!/^https?:\/\//.test(lines[17])) throw new Error('no link: ' + lines[17]);
  step('copied a spoiler-free result');
  await p.screenshot({ path: `${OUT}/share-result.png` });
  console.log(errs.length ? 'ERRORS:\n' + errs.join('\n') : 'No page errors');
  await b.close();
})().catch((e) => { console.error('FAILED', e.message.split('\n')[0]); console.log(errs.join('\n')); process.exit(1); });
