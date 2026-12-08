-- Pencil mode: letters typed as a guess. The letter itself is an ordinary
-- letter in game_cells (it scores, checks and finishes the puzzle like any
-- other); this only marks which squares are guesses, so everyone in the game
-- sees them lighter. Typing over a square in ink clears its mark (the app
-- does that); erasing or revealing a square clears it here.

create table pencil_marks (
  game_id uuid not null references games on delete cascade,
  idx int not null check (idx >= 0),
  marked_at timestamptz not null default now(),
  primary key (game_id, idx)
);
alter table pencil_marks enable row level security;
create policy "see pencil marks of my games" on pencil_marks for select to authenticated using (can_play(game_id));
create policy "mark guesses in my games" on pencil_marks for insert to authenticated
  with check (can_play(game_id) and exists (select 1 from games where id = game_id and completed_at is null));
create policy "unmark guesses in my games" on pencil_marks for delete to authenticated using (can_play(game_id));
revoke all on table pencil_marks from anon, authenticated;
grant select, insert, delete on table pencil_marks to authenticated;
grant all on table pencil_marks to service_role;
alter publication supabase_realtime add table pencil_marks;
alter table pencil_marks replica identity full; -- deletes say which square

create function clear_pencil_mark() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'DELETE' then
    delete from pencil_marks where game_id = old.game_id and idx = old.idx;
  elsif new.revealed then
    delete from pencil_marks where game_id = new.game_id and idx = new.idx;
  end if;
  return null;
end $$;
create trigger game_cells_clear_pencil after update or delete on game_cells
  for each row execute function clear_pencil_mark();
revoke execute on function clear_pencil_mark() from public, anon, authenticated;

-- A finished puzzle shows its letters plainly.
create function clear_pencil_on_finish() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.completed_at is not null and old.completed_at is null then
    delete from pencil_marks where game_id = new.id;
  end if;
  return null;
end $$;
create trigger games_clear_pencil after update of completed_at on games
  for each row execute function clear_pencil_on_finish();
revoke execute on function clear_pencil_on_finish() from public, anon, authenticated;
