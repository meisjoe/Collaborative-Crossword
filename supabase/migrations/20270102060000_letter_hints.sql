-- Letter Set hints: tap a blank to show the first letter of that missing
-- word. Hints are shared in a group game. The app names a blank by its
-- length and place (words A to Z), so the word itself never leaves the server.
create table letter_hints (
  game_id uuid not null references letter_games on delete cascade,
  word text not null,
  user_id uuid references auth.users on delete set null,
  created_at timestamptz not null default now(),
  primary key (game_id, word)
);
alter table letter_hints enable row level security;
create policy "see hints in my letter games" on letter_hints for select to authenticated using (can_play_letters(game_id));
alter publication supabase_realtime add table letter_hints;

-- Show the first letter of the idx-th (from 0) word of this length, A to Z.
-- Returns {result: 'shown' | 'already_found', first}.
create function letter_hint(gm uuid, len int, idx int) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  g letter_games;
  wd text;
begin
  if not can_play_letters(gm) then raise exception 'not_allowed'; end if;
  select * into g from letter_games where id = gm;
  select w into wd from letter_answers a, unnest(a.words) w
  where a.puzzle_id = g.puzzle_id and length(w) = len
  order by w offset idx limit 1;
  if wd is null then raise exception 'no_such_word'; end if;
  if exists (select 1 from letter_finds f where f.game_id = gm and f.word = wd) then
    return jsonb_build_object('result', 'already_found');
  end if;
  insert into letter_hints (game_id, word, user_id) values (gm, wd, auth.uid()) on conflict do nothing;
  return jsonb_build_object('result', 'shown', 'first', left(wd, 1));
end $$;
revoke execute on function letter_hint(uuid, int, int) from public, anon;
grant execute on function letter_hint(uuid, int, int) to authenticated;

-- The game state's slots now carry first letters: a found word, the first
-- letter of a hinted one, or null.
create or replace function letter_game_state(gm uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  g letter_games;
  p letter_puzzles;
begin
  if not can_play_letters(gm) then raise exception 'not_allowed'; end if;
  select * into g from letter_games where id = gm;
  select * into p from letter_puzzles where id = g.puzzle_id;
  return jsonb_build_object(
    'id', g.id, 'group_id', g.group_id, 'group_name', (select name from groups where id = g.group_id),
    'daily', g.daily, 'started_at', g.started_at, 'completed_at', g.completed_at,
    'letters', p.letters, 'counts', p.counts, 'total_words', p.total_words, 'total_points', p.total_points,
    'finds', coalesce((select jsonb_agg(jsonb_build_object('word', f.word, 'user_id', f.user_id, 'points', f.points, 'bonus', f.bonus, 'found_at', f.found_at) order by f.found_at)
                       from letter_finds f where f.game_id = gm), '[]'::jsonb),
    -- {"4": ["DEEP", null, ...]}: required words A to Z, unfound ones null.
    'slots', (select jsonb_object_agg(len, slots) from (
               select length(w) as len, jsonb_agg(case when f.word is not null then w end order by w) as slots
               from letter_answers a, unnest(a.words) w
               left join letter_finds f on f.game_id = gm and f.word = w
               where a.puzzle_id = p.id
               group by length(w)) s),
    -- {"4": [null, "C", ...]}: the first letter of each hinted, unfound word.
    'firsts', (select jsonb_object_agg(len, firsts) from (
               select length(w) as len, jsonb_agg(case when h.word is not null and f.word is null then left(w, 1) end order by w) as firsts
               from letter_answers a, unnest(a.words) w
               left join letter_finds f on f.game_id = gm and f.word = w
               left join letter_hints h on h.game_id = gm and h.word = w
               where a.puzzle_id = p.id
               group by length(w)) s),
    'players', case when g.group_id is null then
        jsonb_build_array(jsonb_build_object('id', g.started_by, 'name', (select display_name from profiles where id = g.started_by), 'color', null))
      else coalesce((select jsonb_agg(jsonb_build_object('id', m.user_id, 'name', pr.display_name, 'color', m.color) order by m.joined_at)
                     from group_members m join profiles pr on pr.id = m.user_id where m.group_id = g.group_id), '[]'::jsonb)
      end
  );
end $$;
