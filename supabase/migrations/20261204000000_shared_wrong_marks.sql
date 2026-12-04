-- Letters marked wrong by "Check" are shared with everyone in the game (they
-- show crossed out), until someone changes or clears that square.

create table cell_marks (
  game_id uuid not null references games on delete cascade,
  idx int not null,
  marked_at timestamptz not null default now(),
  primary key (game_id, idx)
);
alter table cell_marks enable row level security;
create policy "see marks of my games" on cell_marks for select to authenticated using (can_play(game_id));
revoke all on table cell_marks from anon, authenticated;
grant select on table cell_marks to authenticated;
grant all on table cell_marks to service_role;
alter publication supabase_realtime add table cell_marks;
-- Deletes must carry the whole row so subscribers can tell which square cleared.
alter table cell_marks replica identity full;

-- A square whose letter changes (or is erased) is no longer the checked mistake.
create function clear_cell_mark() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'DELETE' then
    delete from cell_marks where game_id = old.game_id and idx = old.idx;
  elsif tg_op = 'INSERT' or new.letter is distinct from old.letter or new.revealed then
    delete from cell_marks where game_id = new.game_id and idx = new.idx;
  end if;
  return null;
end $$;
create trigger game_cells_clear_mark after insert or update or delete on game_cells
  for each row execute function clear_cell_mark();

create or replace function check_cells(gm uuid, cells int[] default null, clear boolean default false) returns int[]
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
    else
      insert into cell_marks (game_id, idx) select gm, unnest(wrong) on conflict do nothing;
    end if;
  end if;
  return wrong;
end $$;
