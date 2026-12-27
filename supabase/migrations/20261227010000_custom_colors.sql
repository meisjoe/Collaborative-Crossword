-- Custom letter colors. Any color can be picked, as long as it's readable on
-- a white square, clearly different from the colors other members of the
-- group use, and not mistaken for the colors the grid reserves (blue for
-- revealed letters, red for wrong ones, the default text color). The palette
-- colors follow the same "clearly different" rule, so two near-identical
-- purples can't end up in one group. Each player keeps their last few custom
-- colors to pick again.
--
-- The app (app/lib/colors.ts) uses the same math and limits, to grey out
-- colors before you pick them.

alter table profiles add column recent_colors text[] not null default '{}';

-- Distance between two #rrggbb colors as people see it (CIE76 in Lab).
create function color_distance(a text, b text) returns double precision
language plpgsql immutable set search_path = public as $$
declare
  la double precision[]; lb double precision[];
begin
  la := color_lab(a); lb := color_lab(b);
  return sqrt((la[1]-lb[1])^2 + (la[2]-lb[2])^2 + (la[3]-lb[3])^2);
end $$;

create function color_channel(h text, i int) returns double precision
language sql immutable as $$
  select case when c <= 0.04045 then c / 12.92 else ((c + 0.055) / 1.055) ^ 2.4 end
  from (select ('x' || substr(h, i, 2))::bit(8)::int / 255.0 as c) s
$$;

create function color_lab(h text) returns double precision[]
language plpgsql immutable set search_path = public as $$
declare
  r double precision := color_channel(h, 2);
  g double precision := color_channel(h, 4);
  b double precision := color_channel(h, 6);
  x double precision; y double precision; z double precision;
  fx double precision; fy double precision; fz double precision;
begin
  x := (0.4124*r + 0.3576*g + 0.1805*b) / 0.95047;
  y := 0.2126*r + 0.7152*g + 0.0722*b;
  z := (0.0193*r + 0.1192*g + 0.9505*b) / 1.08883;
  fx := case when x > 216.0/24389 then cbrt(x) else (24389.0/27*x + 16) / 116 end;
  fy := case when y > 216.0/24389 then cbrt(y) else (24389.0/27*y + 16) / 116 end;
  fz := case when z > 216.0/24389 then cbrt(z) else (24389.0/27*z + 16) / 116 end;
  return array[116*fy - 16, 500*(fx - fy), 200*(fy - fz)];
end $$;

-- Contrast ratio against white (WCAG).
create function color_contrast_white(h text) returns double precision
language sql immutable set search_path = public as $$
  select 1.05 / (0.2126*color_channel(h,2) + 0.7152*color_channel(h,4) + 0.0722*color_channel(h,6) + 0.05)
$$;

insert into app_config (key, value) values
  ('color_min_distance', '20'),
  ('color_min_contrast', '2.8'),
  ('color_reserved', '["#3a6fd9", "#d93a3a", "#1d1d1b"]')
on conflict (key) do nothing;

-- Why a color can't be used by this member of the group (null if it can).
create function color_problem(g uuid, who uuid, c text) returns text
language plpgsql stable security definer set search_path = public as $$
declare
  min_d double precision := (select value::text::double precision from app_config where key = 'color_min_distance');
begin
  if c is null or c !~ '^#[0-9a-f]{6}$' then return 'not_a_color'; end if;
  if not (c = any (player_colors())) then
    if color_contrast_white(c) < (select value::text::double precision from app_config where key = 'color_min_contrast') then return 'color_too_light'; end if;
    if exists (select 1 from app_config, jsonb_array_elements_text(value) r where key = 'color_reserved' and color_distance(c, r) < min_d) then return 'color_reserved'; end if;
  end if;
  if exists (select 1 from group_members m where m.group_id = g and m.user_id <> who and m.color is not null and color_distance(c, m.color) < min_d) then
    return 'color_taken';
  end if;
  return null;
end $$;

-- First palette color clearly different from everyone's in the group; failing
-- that, the first one nobody has exactly.
create or replace function free_color(g uuid) returns text
language sql stable security definer set search_path = public as $$
  select c from unnest(player_colors()) with ordinality as p(c, i)
  where not exists (select 1 from group_members m where m.group_id = g and m.color = p.c)
  order by exists (select 1 from group_members m where m.group_id = g and m.color is not null
                   and color_distance(m.color, p.c) < (select value::text::double precision from app_config where key = 'color_min_distance')), i
  limit 1
$$;

-- Pick your color in a group: from the palette or your own.
create or replace function set_my_color(g uuid, new_color text) returns void
language plpgsql security definer set search_path = public as $$
declare
  c text := lower(btrim(new_color));
  problem text;
begin
  if not is_member(g, auth.uid()) then raise exception 'not_a_member'; end if;
  perform pg_advisory_xact_lock(hashtext('group-colors:' || g::text));
  problem := color_problem(g, auth.uid(), c);
  if problem is not null then raise exception '%', problem; end if;
  update group_members set color = c where group_id = g and user_id = auth.uid();
  -- Remember custom colors, newest first, last 6.
  if not (c = any (player_colors())) then
    update profiles set recent_colors = (array[c] || array_remove(recent_colors, c))[1:6] where id = auth.uid();
  end if;
end $$;

-- My recent custom colors.
create function my_recent_colors() returns text[]
language sql stable security definer set search_path = public as $$
  select recent_colors from profiles where id = auth.uid()
$$;

-- The limits, for the app.
create function color_rules() returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'min_distance', (select value from app_config where key = 'color_min_distance'),
    'min_contrast', (select value from app_config where key = 'color_min_contrast'),
    'reserved', (select value from app_config where key = 'color_reserved'))
$$;

revoke execute on function color_problem(uuid, uuid, text), free_color(uuid) from public, anon, authenticated;
revoke execute on function my_recent_colors(), color_rules() from public, anon;
grant execute on function my_recent_colors(), color_rules(), set_my_color(uuid, text) to authenticated;
