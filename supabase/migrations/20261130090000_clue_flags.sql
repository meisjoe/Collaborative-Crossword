-- Admins can flag a clue for a rewrite straight from a puzzle, without waiting
-- for play data. Flagged clues show at the top of Admin > Clues until they're
-- rewritten or kept.

create table clue_flags (
  answer text not null,
  clue text not null,
  flagged_by uuid references profiles on delete set null,
  flagged_at timestamptz not null default now(),
  primary key (answer, clue)
);
alter table clue_flags enable row level security;

-- Flag (on = true) or unflag the clue at puzzle p, dir, number. Returns whether it's flagged now.
create function admin_flag_clue(p uuid, the_dir text, the_number int, on_ boolean default true) returns boolean
language plpgsql security definer set search_path = public as $$
declare
  w record;
begin
  perform require_admin();
  select answer, clue into w from puzzle_words where puzzle_id = p and dir = the_dir and number = the_number;
  if w.answer is null or w.clue is null then raise exception 'not_found'; end if;
  if on_ then
    insert into clue_flags (answer, clue, flagged_by) values (w.answer, w.clue, auth.uid()) on conflict do nothing;
  else
    delete from clue_flags where answer = w.answer and clue = w.clue;
  end if;
  return on_;
end $$;

-- Which clues in this puzzle are flagged (so the button shows its state).
create function admin_flagged_clues(p uuid) returns table (dir text, number int)
language plpgsql stable security definer set search_path = public as $$
begin
  perform require_admin();
  return query select w.dir, w.number from puzzle_words w join clue_flags f on f.answer = w.answer and f.clue = w.clue where w.puzzle_id = p;
end $$;

-- Review list: flagged clues first (whatever their play count), then the ones players struggle with.
drop function admin_clue_review();
create function admin_clue_review()
returns table (answer text, clue text, rated_difficulty smallint, current_difficulty smallint, plays bigint, help_rate numeric,
               hinted bigint, checked bigint, revealed bigint, puzzles bigint, flagged boolean)
language plpgsql stable security definer set search_path = public as $$
begin
  perform require_admin();
  return query
  select f.answer, f.clue,
    (select min(w.rated_difficulty) from puzzle_words w where w.answer = f.answer and w.clue = f.clue)::smallint,
    (select max(w.clue_difficulty) from puzzle_words w where w.answer = f.answer and w.clue = f.clue)::smallint,
    coalesce(st.plays, 0), coalesce(st.help_rate, 0), coalesce(st.hinted, 0), coalesce(st.checked, 0), coalesce(st.revealed, 0),
    (select count(distinct w.puzzle_id) from puzzle_words w where w.answer = f.answer and w.clue = f.clue),
    true
  from (select * from clue_flags order by flagged_at desc) f
  left join clue_stats st on st.answer = f.answer and st.clue = f.clue;

  return query
  select st.answer, st.clue, st.rated_difficulty, st.current_difficulty::smallint, st.plays, st.help_rate, st.hinted, st.checked, st.revealed,
    (select count(distinct w.puzzle_id) from puzzle_words w where w.answer = st.answer and w.clue = st.clue),
    false
  from clue_stats st
  where st.plays >= config_int('clue_min_plays') and st.help_rate > config_num('clue_rewrite_help')
    and not exists (select 1 from clue_locks l where l.answer = st.answer and l.clue = st.clue)
    and not exists (select 1 from clue_flags f where f.answer = st.answer and f.clue = st.clue)
  order by st.help_rate desc, st.plays desc
  limit 200;
end $$;

-- Rewriting or keeping a clue settles its flag.
create function clear_clue_flag() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.reason in ('admin_rewrite', 'admin_keep') then
    delete from clue_flags where answer = new.answer and clue = new.clue;
  end if;
  return new;
end $$;
create trigger clear_clue_flag after insert on clue_adjustments for each row execute function clear_clue_flag();

revoke execute on function admin_flag_clue(uuid, text, int, boolean), admin_flagged_clues(uuid), admin_clue_review() from public, anon;
grant execute on function admin_flag_clue(uuid, text, int, boolean), admin_flagged_clues(uuid), admin_clue_review() to authenticated;
