-- Players can report a clue that seems wrong, unclear or unkind. Reported clues
-- join the clue editors' review list (Staff tools > Clues) with how many people
-- reported them and why, until an editor rewrites or keeps the clue.

create table clue_reports (
  id bigint generated always as identity primary key,
  answer text not null,
  clue text not null,
  reported_by uuid not null references profiles on delete cascade,
  reason text not null check (reason in ('wrong', 'unclear', 'typo', 'unkind', 'other')),
  note text check (char_length(note) <= 200),
  reported_at timestamptz not null default now(),
  unique (answer, clue, reported_by)
);
create index clue_reports_clue on clue_reports (answer, clue);
create index clue_reports_by on clue_reports (reported_by, reported_at);
alter table clue_reports enable row level security;
-- No direct access: everything goes through the functions below.

-- Report the clue at (dir, number) in a game you're playing. Reporting the same
-- clue again updates your reason. Returns true.
create function report_clue(g uuid, the_dir text, the_number int, the_reason text, the_note text default null) returns boolean
language plpgsql security definer set search_path = public as $$
declare
  w record;
  n text := nullif(btrim(the_note), '');
begin
  if auth.uid() is null then raise exception 'not_signed_in'; end if;
  if not can_play(g) then raise exception 'not_allowed'; end if;
  if contains_link(n) then raise exception 'links_not_allowed'; end if;
  select pw.answer, pw.clue into w
  from games gm join puzzle_words pw on pw.puzzle_id = gm.puzzle_id
  where gm.id = g and pw.dir = the_dir and pw.number = the_number;
  if w.answer is null or w.clue is null then raise exception 'not_found'; end if;
  if (select count(*) from clue_reports where reported_by = auth.uid() and reported_at > now() - interval '1 day') >= 20 then
    raise exception 'too_many_reports';
  end if;
  insert into clue_reports (answer, clue, reported_by, reason, note)
  values (w.answer, w.clue, auth.uid(), the_reason, left(n, 200))
  on conflict (answer, clue, reported_by) do update set reason = excluded.reason, note = excluded.note, reported_at = now();
  return true;
end $$;

-- Which clues in this game I've already reported (so the menu can say so).
create function my_clue_reports(g uuid) returns table (dir text, number int)
language sql stable security definer set search_path = public as $$
  select pw.dir, pw.number
  from games gm
  join puzzle_words pw on pw.puzzle_id = gm.puzzle_id
  join clue_reports r on r.answer = pw.answer and r.clue = pw.clue and r.reported_by = auth.uid()
  where gm.id = g and can_play(g);
$$;

-- Review list: flagged or reported clues first (most reports first), then the
-- ones players struggle with.
drop function admin_clue_review();
create function admin_clue_review()
returns table (answer text, clue text, rated_difficulty smallint, current_difficulty smallint, plays bigint, help_rate numeric,
               hinted bigint, checked bigint, revealed bigint, puzzles bigint, flagged boolean,
               reports bigint, report_reasons text[], report_notes text[])
language plpgsql stable security definer set search_path = public as $$
begin
  perform require_staff(1);
  return query
  with marked as (
    select f.answer, f.clue, true as staff_flag, f.flagged_at as at from clue_flags f
    union all
    select r.answer, r.clue, false, max(r.reported_at) from clue_reports r group by r.answer, r.clue
  ), m as (
    select mk.answer, mk.clue, bool_or(mk.staff_flag) as staff_flag, max(mk.at) as at from marked mk group by mk.answer, mk.clue
  )
  select m.answer, m.clue,
    (select min(w.rated_difficulty) from puzzle_words w where w.answer = m.answer and w.clue = m.clue)::smallint,
    (select max(w.clue_difficulty) from puzzle_words w where w.answer = m.answer and w.clue = m.clue)::smallint,
    coalesce(st.plays, 0), coalesce(st.help_rate, 0), coalesce(st.hinted, 0), coalesce(st.checked, 0), coalesce(st.revealed, 0),
    (select count(distinct w.puzzle_id) from puzzle_words w where w.answer = m.answer and w.clue = m.clue),
    m.staff_flag,
    (select count(*) from clue_reports r where r.answer = m.answer and r.clue = m.clue),
    coalesce((select array_agg(distinct r.reason) from clue_reports r where r.answer = m.answer and r.clue = m.clue), '{}'),
    coalesce((select array_agg(x.note) from (select r.note from clue_reports r where r.answer = m.answer and r.clue = m.clue and r.note is not null order by r.reported_at desc limit 5) x), '{}')
  from m
  left join clue_stats st on st.answer = m.answer and st.clue = m.clue
  order by m.staff_flag desc, (select count(*) from clue_reports r where r.answer = m.answer and r.clue = m.clue) desc, m.at desc;

  return query
  select st.answer, st.clue, st.rated_difficulty, st.current_difficulty::smallint, st.plays, st.help_rate, st.hinted, st.checked, st.revealed,
    (select count(distinct w.puzzle_id) from puzzle_words w where w.answer = st.answer and w.clue = st.clue),
    false, 0::bigint, '{}'::text[], '{}'::text[]
  from clue_stats st
  where st.plays >= config_int('clue_min_plays') and st.help_rate > config_num('clue_rewrite_help')
    and not exists (select 1 from clue_locks l where l.answer = st.answer and l.clue = st.clue)
    and not exists (select 1 from clue_flags f where f.answer = st.answer and f.clue = st.clue)
    and not exists (select 1 from clue_reports r where r.answer = st.answer and r.clue = st.clue)
  order by st.help_rate desc, st.plays desc
  limit 200;
end $$;

-- Rewriting or keeping a clue settles its flag and its reports.
create or replace function clear_clue_flag() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.reason in ('admin_rewrite', 'admin_keep') then
    delete from clue_flags where answer = new.answer and clue = new.clue;
    delete from clue_reports where answer = new.answer and clue = new.clue;
  end if;
  return new;
end $$;

revoke all on table clue_reports from public, anon, authenticated;
revoke execute on function report_clue(uuid, text, int, text, text), my_clue_reports(uuid), admin_clue_review() from public, anon;
grant execute on function report_clue(uuid, text, int, text, text), my_clue_reports(uuid), admin_clue_review() to authenticated;
