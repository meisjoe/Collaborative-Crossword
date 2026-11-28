-- Help options and what they cost. Penalties apply to a word in a game (in a
-- group game, help anyone uses applies to everyone), and are settled when the
-- word is solved:
--   hint (another clue for the word): -25% each
--   check / clear mistakes: x0.5 for words that had a mistake
--   reveal (square, word, puzzle): no points for those words

insert into app_config (key, value) values
  ('hint_penalty', '0.25'),
  ('check_multiplier', '0.5');

create function config_num(k text) returns numeric
language sql stable security definer set search_path = public as $$
  select (value #>> '{}')::numeric from app_config where key = k
$$;

-- Extra clues for each word, handed out one at a time as hints. Server-only.
alter table puzzle_words add column alt_clues text[] not null default '{}';

-- Help used on each word of a game. Players can read it (to show costs and
-- hints); only the functions below write it.
create table game_word_help (
  game_id uuid not null references games on delete cascade,
  dir text not null,
  number int not null,
  hints int not null default 0,
  checked boolean not null default false,  -- a mistake was found by check / clear
  revealed boolean not null default false, -- part of the word was revealed
  primary key (game_id, dir, number)
);
alter table game_word_help enable row level security;
create policy "see help in my games" on game_word_help for select to authenticated using (can_play(game_id));

-- The hints shown so far, so everyone in a group sees them.
create table game_hints (
  id bigint generated always as identity primary key,
  game_id uuid not null references games on delete cascade,
  dir text not null,
  number int not null,
  clue text not null,
  used_by uuid references profiles on delete set null,
  created_at timestamptz not null default now()
);
alter table game_hints enable row level security;
create policy "see hints in my games" on game_hints for select to authenticated using (can_play(game_id));

alter publication supabase_realtime add table game_word_help, game_hints;

-- What a word's help has done to its value (1 = full points, 0 = none).
create function word_multiplier(gm uuid, d text, num int) returns numeric
language sql stable security definer set search_path = public as $$
  select case
    when h.revealed then 0
    else greatest(0, 1 - config_num('hint_penalty') * h.hints)
         * case when h.checked then config_num('check_multiplier') else 1 end
  end
  from game_word_help h where h.game_id = gm and h.dir = d and h.number = num
  union all select 1
  limit 1
$$;

create function note_help(gm uuid, d text, num int, add_hint boolean, mark_checked boolean, mark_revealed boolean) returns void
language sql security definer set search_path = public as $$
  insert into game_word_help (game_id, dir, number, hints, checked, revealed)
  values (gm, d, num, case when add_hint then 1 else 0 end, mark_checked, mark_revealed)
  on conflict (game_id, dir, number) do update set
    hints = game_word_help.hints + case when add_hint then 1 else 0 end,
    checked = game_word_help.checked or mark_checked,
    revealed = game_word_help.revealed or mark_revealed
$$;

-- Words through these cells that haven't been scored yet in this game.
create function open_words(gm uuid, target_cells int[]) returns setof puzzle_words
language sql stable security definer set search_path = public as $$
  select w.* from puzzle_words w join games g on g.puzzle_id = w.puzzle_id
  where g.id = gm and w.cells && target_cells
    and not exists (select 1 from score_events s where s.game_id = gm and s.dir = w.dir and s.number = w.number)
$$;

-- Check some squares (or the whole puzzle, if cells is null). Returns the
-- wrong ones; with clear = true they're also erased. Words that had a mistake
-- drop to half points.
create function check_cells(gm uuid, cells int[] default null, clear boolean default false) returns int[]
language plpgsql security definer set search_path = public as $$
declare
  sol text;
  wrong int[];
  w puzzle_words;
begin
  if not can_play(gm) then raise exception 'not_a_player'; end if;
  if exists (select 1 from games where id = gm and completed_at is not null) then raise exception 'game_finished'; end if;
  select s.solution into sol from games x join puzzle_solutions s on s.puzzle_id = x.puzzle_id where x.id = gm;
  select coalesce(array_agg(idx order by idx), '{}') into wrong
  from game_cells
  where game_id = gm and not revealed and substr(sol, idx + 1, 1) <> letter
    and (cells is null or idx = any (cells));
  if cardinality(wrong) > 0 then
    for w in select * from open_words(gm, wrong) loop
      perform note_help(gm, w.dir, w.number, false, true, false);
    end loop;
    if clear then
      delete from game_cells where game_id = gm and idx = any (wrong);
    end if;
  end if;
  return wrong;
end $$;

-- The old "Check" button checks the whole puzzle (and now costs points).
create or replace function check_game(gm uuid) returns int[]
language sql security definer set search_path = public as $$ select check_cells(gm, null, false) $$;

-- Another clue for a word. Each one costs 25% of the word's points.
create function get_hint(gm uuid, d text, num int) returns text
language plpgsql security definer set search_path = public as $$
declare
  w puzzle_words;
  used int;
  clue text;
begin
  if not can_play(gm) then raise exception 'not_a_player'; end if;
  if exists (select 1 from games where id = gm and completed_at is not null) then raise exception 'game_finished'; end if;
  select pw.* into w from puzzle_words pw join games g on g.puzzle_id = pw.puzzle_id
  where g.id = gm and pw.dir = d and pw.number = num;
  if not found then raise exception 'no_such_word'; end if;
  select count(*) into used from game_hints where game_id = gm and dir = d and number = num;
  if used >= cardinality(w.alt_clues) then raise exception 'no_more_hints'; end if;
  clue := w.alt_clues[used + 1];
  insert into game_hints (game_id, dir, number, clue, used_by) values (gm, d, num, clue, auth.uid());
  if not exists (select 1 from score_events where game_id = gm and dir = d and number = num) then
    perform note_help(gm, d, num, true, false, false);
  end if;
  return clue;
end $$;

-- Revealing also records which words were revealed (they score nothing).
create or replace function reveal_cells(gm uuid, cells int[] default null) returns void
language plpgsql security definer set search_path = public as $$
declare
  sol text;
  targets int[];
  w puzzle_words;
begin
  if not can_play(gm) then raise exception 'not_a_player'; end if;
  select s.solution into sol from games x join puzzle_solutions s on s.puzzle_id = x.puzzle_id where x.id = gm;
  select array_agg(i - 1) into targets from generate_series(1, length(sol)) i
  where substr(sol, i, 1) <> '#' and (cells is null or (i - 1) = any (cells));
  for w in select * from open_words(gm, targets) loop
    perform note_help(gm, w.dir, w.number, false, false, true);
  end loop;
  insert into game_cells (game_id, idx, letter, filled_by, revealed)
  select gm, t, substr(sol, t + 1, 1), null, true from unnest(targets) t
  on conflict (game_id, idx) do update set letter = excluded.letter, revealed = true, filled_by = null;
end $$;

-- What each word is worth right now in a game (for the clue bar), and how
-- many hints are left.
create function word_values(gm uuid)
returns table (dir text, number int, base_points int, multiplier numeric, points int, hints_left int, scored boolean)
language sql stable security definer set search_path = public as $$
  select w.dir, w.number,
         word_points(cardinality(w.cells), w.zipf, w.abbreviation, w.clue_difficulty),
         word_multiplier(gm, w.dir, w.number),
         floor(word_points(cardinality(w.cells), w.zipf, w.abbreviation, w.clue_difficulty) * word_multiplier(gm, w.dir, w.number))::int,
         cardinality(w.alt_clues) - (select count(*) from game_hints h where h.game_id = gm and h.dir = w.dir and h.number = w.number)::int,
         exists (select 1 from score_events s where s.game_id = gm and s.dir = w.dir and s.number = w.number)
  from puzzle_words w join games g on g.puzzle_id = w.puzzle_id
  where g.id = gm and can_play(gm)
$$;

-- Scoring applies the word's help multiplier.
create or replace function score_words() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  gm games;
  sol text;
  w puzzle_words;
  winner uuid;
  winner_region text;
  n int;
  pts int;
begin
  select * into gm from games where id = new.game_id;
  select solution into sol from puzzle_solutions where puzzle_id = gm.puzzle_id;
  for w in select * from puzzle_words where puzzle_id = gm.puzzle_id and new.idx = any (cells) loop
    continue when exists (select 1 from score_events where game_id = gm.id and dir = w.dir and number = w.number);
    select count(*) into n from game_cells c
      where c.game_id = gm.id and c.idx = any (w.cells) and not c.revealed and substr(sol, c.idx + 1, 1) = c.letter;
    continue when n <> cardinality(w.cells);
    select c.filled_by into winner from game_cells c
      where c.game_id = gm.id and c.idx = any (w.cells) and c.filled_by is not null
      group by c.filled_by
      order by count(*) desc, max(c.updated_at) desc
      limit 1;
    continue when winner is null;
    continue when exists (select 1 from score_events where user_id = winner and puzzle_id = gm.puzzle_id and dir = w.dir and number = w.number);
    pts := floor(word_points(cardinality(w.cells), w.zipf, w.abbreviation, w.clue_difficulty) * word_multiplier(gm.id, w.dir, w.number));
    continue when pts <= 0;
    select region into winner_region from profiles where id = winner;
    insert into score_events (user_id, game_id, puzzle_id, dir, number, points, week, region)
    values (winner, gm.id, gm.puzzle_id, w.dir, w.number, pts, player_week(winner), winner_region)
    on conflict do nothing;
  end loop;
  return new;
end $$;

revoke execute on function word_multiplier(uuid, text, int), note_help(uuid, text, int, boolean, boolean, boolean),
  open_words(uuid, int[]), config_num(text) from public, anon, authenticated;
grant execute on function check_cells(uuid, int[], boolean), check_game(uuid), get_hint(uuid, text, int),
  reveal_cells(uuid, int[]), word_values(uuid) to authenticated;
