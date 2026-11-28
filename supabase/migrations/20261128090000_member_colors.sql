-- Each member picks their letter/cursor color in each group. No two members
-- of a group share a color. Blue is left out: it marks revealed letters.

insert into app_config (key, value) values ('player_colors', '[
  "#2f9e6b", "#c2410c", "#9333ea", "#db2777", "#ca8a04", "#0d9488",
  "#be123c", "#65a30d", "#7c3aed", "#ea580c", "#4b5563", "#a16207"
]');

alter table group_members add column color text;
create unique index group_members_color_unique on group_members (group_id, color) where color is not null;

create function player_colors() returns text[]
language sql stable security definer set search_path = public as $$
  select array(select jsonb_array_elements_text(value) from app_config where key = 'player_colors')
$$;

-- First color nobody in the group is using (null if all are taken).
create function free_color(g uuid) returns text
language sql stable security definer set search_path = public as $$
  select c from unnest(player_colors()) with ordinality as p(c, i)
  where not exists (select 1 from group_members m where m.group_id = g and m.color = p.c)
  order by i limit 1
$$;

-- New members get a free color automatically.
create function assign_member_color() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.color is null then
    -- Serialize joins per group so two people can't take the same color.
    perform pg_advisory_xact_lock(hashtext('group-colors:' || new.group_id::text));
    new.color := free_color(new.group_id);
  end if;
  return new;
end $$;
create trigger group_member_color before insert on group_members for each row execute function assign_member_color();

-- Existing members, in join order.
do $$
declare m record;
begin
  for m in select group_id, user_id from group_members where color is null order by joined_at loop
    update group_members set color = free_color(m.group_id) where group_id = m.group_id and user_id = m.user_id;
  end loop;
end $$;

-- Pick your color in a group.
create function set_my_color(g uuid, new_color text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not is_member(g, auth.uid()) then raise exception 'not_a_member'; end if;
  if not (new_color = any (player_colors())) then raise exception 'not_a_color'; end if;
  perform pg_advisory_xact_lock(hashtext('group-colors:' || g::text));
  if exists (select 1 from group_members where group_id = g and color = new_color and user_id <> auth.uid()) then
    raise exception 'color_taken';
  end if;
  update group_members set color = new_color where group_id = g and user_id = auth.uid();
end $$;

revoke execute on function free_color(uuid) from public, anon, authenticated;
grant execute on function set_my_color(uuid, text), player_colors() to authenticated;
