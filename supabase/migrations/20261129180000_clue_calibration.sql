-- Clues get easier or harder ratings from how players actually do with them.
--
-- Every finished puzzle records, for each clue, whether the players needed help
-- (a hint, a check or a reveal). Once a clue has been played enough times
-- (clue_min_plays), a daily job sets its difficulty from its help rate, so a
-- clue players struggle with is worth more points from then on (points already
-- earned don't change). Clues so hard that most players need help even when
-- rated hard go on the admin "Clues to review" list to be rewritten or kept.
-- Also: the 1-10 puzzle difficulty is now half words, half clues.

insert into app_config (key, value) values
  ('clue_min_plays', '20'),        -- plays before a clue's rating follows the data
  ('clue_easy_max_help', '0.15'),  -- help rate up to this: easy
  ('clue_medium_max_help', '0.35'),-- up to this: medium; above: hard
  ('clue_rewrite_help', '0.6');    -- above this: suggest a rewrite

-- ---------------------------------------------------------------- 50/50 difficulty

create or replace function compute_difficulty(p uuid) returns int
language sql stable security definer set search_path = public as $$
  with parts as (
    select
      avg(least(1, greatest(0, (4.5 - w.zipf) / 2.5))) as words,
      avg((w.clue_difficulty - 1) / 2.0) as clues
    from puzzle_words w where w.puzzle_id = p
  )
  select greatest(1, least(10, round(1 + 9 * (
    0.5 * least(1, greatest(0, (words - 0.2) / 0.4)) + 0.5 * clues
  ))))::int
  from parts
$$;

-- ---------------------------------------------------------------- answer and clue on each word

alter table puzzle_words
  add column answer text,
  add column clue text,
  add column rated_difficulty smallint; -- the rating it was written with

-- Fill them in when words are added (the solution and clue list are saved first).
create function fill_word_text() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.answer is null then
    select string_agg(substr(s.solution, c + 1, 1), '' order by o) into new.answer
    from puzzle_solutions s, unnest(new.cells) with ordinality as t(c, o)
    where s.puzzle_id = new.puzzle_id;
  end if;
  if new.clue is null then
    select x ->> 'clue' into new.clue
    from puzzles p, jsonb_array_elements(p.clues -> new.dir) x
    where p.id = new.puzzle_id and (x ->> 'number')::int = new.number;
  end if;
  new.rated_difficulty := coalesce(new.rated_difficulty, new.clue_difficulty);
  return new;
end $$;
create trigger fill_word_text before insert on puzzle_words for each row execute function fill_word_text();

update puzzle_words w set
  answer = (select string_agg(substr(s.solution, c + 1, 1), '' order by o) from puzzle_solutions s, unnest(w.cells) with ordinality as t(c, o) where s.puzzle_id = w.puzzle_id),
  clue = (select x ->> 'clue' from puzzles p, jsonb_array_elements(p.clues -> w.dir) x where p.id = w.puzzle_id and (x ->> 'number')::int = w.number),
  rated_difficulty = clue_difficulty;
create index on puzzle_words (answer, clue);

-- ---------------------------------------------------------------- how each clue plays

-- Kept clues: an admin confirmed the rating (or rewrote the clue); the job leaves them alone.
create table clue_locks (
  answer text not null,
  clue text not null,
  difficulty smallint not null check (difficulty between 1 and 3),
  locked_by uuid references profiles on delete set null,
  locked_at timestamptz not null default now(),
  primary key (answer, clue)
);
alter table clue_locks enable row level security;

-- Each finished puzzle counts once per clue (a group game is one play).
create view clue_stats with (security_invoker = true) as
select w.answer, w.clue,
  min(w.rated_difficulty) as rated_difficulty,
  max(w.clue_difficulty) as current_difficulty,
  count(*) as plays,
  count(*) filter (where h.hints > 0 or h.checked or h.revealed) as helped,
  count(*) filter (where h.hints > 0) as hinted,
  count(*) filter (where h.checked) as checked,
  count(*) filter (where h.revealed) as revealed,
  round(count(*) filter (where h.hints > 0 or h.checked or h.revealed)::numeric / count(*), 3) as help_rate
from games g
join puzzle_words w on w.puzzle_id = g.puzzle_id
left join game_word_help h on h.game_id = g.id and h.dir = w.dir and h.number = w.number
where g.completed_at is not null and w.answer is not null and w.clue is not null
group by w.answer, w.clue;
revoke all on clue_stats from anon, authenticated;

-- What the data says a clue's difficulty is.
create function suggested_difficulty(help_rate numeric) returns smallint
language sql stable set search_path = public as $$
  select case
    when help_rate <= config_num('clue_easy_max_help') then 1
    when help_rate <= config_num('clue_medium_max_help') then 2
    else 3 end::smallint
$$;

create table clue_adjustments (
  id bigint generated always as identity primary key,
  answer text not null,
  clue text not null,
  from_difficulty smallint,
  to_difficulty smallint,
  plays bigint,
  help_rate numeric,
  reason text not null default 'data', -- data | admin_keep | admin_rewrite
  new_clue text,
  by_admin uuid references profiles on delete set null,
  created_at timestamptz not null default now()
);
alter table clue_adjustments enable row level security;

-- Daily: set each well-played clue's difficulty from its help rate.
create function recalibrate_clues() returns int
language plpgsql security definer set search_path = public as $$
declare
  s record;
  n int := 0;
  want smallint;
begin
  for s in
    select st.* from clue_stats st
    where st.plays >= config_int('clue_min_plays')
      and not exists (select 1 from clue_locks l where l.answer = st.answer and l.clue = st.clue)
  loop
    want := suggested_difficulty(s.help_rate);
    if want is distinct from s.current_difficulty then
      update puzzle_words set clue_difficulty = want where answer = s.answer and clue = s.clue;
      insert into clue_adjustments (answer, clue, from_difficulty, to_difficulty, plays, help_rate)
      values (s.answer, s.clue, s.current_difficulty, want, s.plays, s.help_rate);
      n := n + 1;
    end if;
  end loop;
  return n;
end $$;
revoke execute on function recalibrate_clues() from public, anon, authenticated;
grant execute on function recalibrate_clues() to service_role;

select cron.schedule('recalibrate-clues', '17 4 * * *', 'select recalibrate_clues()');

-- ---------------------------------------------------------------- admin review

-- Clues most players need help with even as "hard": rewrite them or keep them.
-- Plus recent automatic changes, for a look.
create function admin_clue_review()
returns table (answer text, clue text, rated_difficulty smallint, current_difficulty smallint, plays bigint, help_rate numeric,
               hinted bigint, checked bigint, revealed bigint, puzzles bigint)
language plpgsql stable security definer set search_path = public as $$
begin
  perform require_admin();
  return query
  select st.answer, st.clue, st.rated_difficulty, st.current_difficulty::smallint, st.plays, st.help_rate, st.hinted, st.checked, st.revealed,
    (select count(distinct w.puzzle_id) from puzzle_words w where w.answer = st.answer and w.clue = st.clue)
  from clue_stats st
  where st.plays >= config_int('clue_min_plays') and st.help_rate > config_num('clue_rewrite_help')
    and not exists (select 1 from clue_locks l where l.answer = st.answer and l.clue = st.clue)
  order by st.help_rate desc, st.plays desc
  limit 200;
end $$;

create function admin_clue_changes(lim int default 50)
returns setof clue_adjustments
language plpgsql stable security definer set search_path = public as $$
begin
  perform require_admin();
  return query select * from clue_adjustments order by created_at desc limit least(lim, 500);
end $$;

-- Keep a clue as it is, at a difficulty (stops automatic changes).
create function admin_keep_clue(the_answer text, the_clue text, difficulty smallint) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform require_admin();
  if difficulty not between 1 and 3 then raise exception 'bad_difficulty'; end if;
  insert into clue_locks (answer, clue, difficulty, locked_by) values (the_answer, the_clue, difficulty, auth.uid())
  on conflict (answer, clue) do update set difficulty = excluded.difficulty, locked_by = excluded.locked_by, locked_at = now();
  update puzzle_words set clue_difficulty = difficulty where answer = the_answer and clue = the_clue;
  insert into clue_adjustments (answer, clue, to_difficulty, reason, by_admin) values (the_answer, the_clue, difficulty, 'admin_keep', auth.uid());
end $$;

-- Rewrite a clue everywhere it's used. Its play data starts fresh under the new wording.
create function admin_rewrite_clue(the_answer text, the_clue text, new_clue text, difficulty smallint) returns int
language plpgsql security definer set search_path = public as $$
declare
  w record;
  n int := 0;
  nc text := trim(new_clue);
begin
  perform require_admin();
  if difficulty not between 1 and 3 then raise exception 'bad_difficulty'; end if;
  if char_length(nc) not between 1 and 80 then raise exception 'bad_clue'; end if;
  if contains_link(nc) then raise exception 'links_not_allowed'; end if;
  if position(upper(the_answer) in upper(regexp_replace(nc, '[^A-Za-z]', '', 'g'))) > 0 then raise exception 'clue_contains_answer'; end if;
  for w in select puzzle_id, dir, number from puzzle_words where answer = the_answer and clue = the_clue loop
    update puzzles p set clues = jsonb_set(p.clues, array[w.dir],
      (select jsonb_agg(case when (x ->> 'number')::int = w.number then jsonb_set(x, '{clue}', to_jsonb(nc)) else x end order by o)
       from jsonb_array_elements(p.clues -> w.dir) with ordinality as t(x, o)))
    where p.id = w.puzzle_id;
    n := n + 1;
  end loop;
  update puzzle_words set clue = nc, clue_difficulty = difficulty, rated_difficulty = difficulty
  where answer = the_answer and clue = the_clue;
  insert into clue_adjustments (answer, clue, from_difficulty, to_difficulty, reason, new_clue, by_admin)
  values (the_answer, the_clue, null, difficulty, 'admin_rewrite', nc, auth.uid());
  return n;
end $$;

grant execute on function admin_clue_review(), admin_clue_changes(int), admin_keep_clue(text, text, smallint),
  admin_rewrite_clue(text, text, text, smallint) to authenticated;

update puzzles p set difficulty_score = compute_difficulty(p.id)
where exists (select 1 from puzzle_words w where w.puzzle_id = p.id);
