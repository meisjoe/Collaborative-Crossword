-- Administration: admin accounts, free access granted by an admin (for a set
-- time or with no end), bans, usage stats per account, a support inbox, and a
-- log of every admin action.
--
-- Admins are added from the command line only (scripts/make-admin.mjs), never
-- from the app, so an admin account can't be created by a bug or a trick.

-- ---------------------------------------------------------------- admins

create table admins (
  user_id uuid primary key references profiles on delete cascade,
  added_at timestamptz not null default now()
);
alter table admins enable row level security; -- no policies: read through functions

create function is_admin(u uuid default auth.uid()) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from admins where user_id = u)
$$;

create function require_admin() returns void
language plpgsql stable security definer set search_path = public as $$
begin
  if not is_admin() then raise exception 'not_admin'; end if;
end $$;

create function am_i_admin() returns boolean
language sql stable security definer set search_path = public as $$ select is_admin() $$;

create table admin_actions (
  id bigint generated always as identity primary key,
  admin_id uuid references profiles on delete set null,
  target_id uuid references profiles on delete cascade,
  action text not null,
  details jsonb not null default '{}',
  created_at timestamptz not null default now()
);
create index on admin_actions (target_id, created_at desc);
alter table admin_actions enable row level security;

create function log_admin_action(target uuid, what text, info jsonb default '{}') returns void
language sql security definer set search_path = public as $$
  insert into admin_actions (admin_id, target_id, action, details) values (auth.uid(), target, what, info)
$$;

-- ---------------------------------------------------------------- free access

-- Unlimited puzzles given by an admin. ends_at null = no end.
create table access_grants (
  id bigint generated always as identity primary key,
  user_id uuid not null references profiles on delete cascade,
  starts_at timestamptz not null default now(),
  ends_at timestamptz,
  note text,
  granted_by uuid references profiles on delete set null,
  revoked_at timestamptz,
  created_at timestamptz not null default now(),
  check (ends_at is null or ends_at > starts_at)
);
create index on access_grants (user_id);
alter table access_grants enable row level security;
create policy "see own free access" on access_grants for select to authenticated using (user_id = auth.uid());

-- When someone's free access ends: null = none, 'infinity' = never. Grants are
-- back to back (each starts where the last ends), so the end of the latest one counts.
create function gift_until(u uuid) returns timestamptz
language sql stable security definer set search_path = public as $$
  select case when bool_or(ends_at is null) then 'infinity'::timestamptz else max(ends_at) end
  from access_grants
  where user_id = u and revoked_at is null and (ends_at is null or ends_at > now())
    and exists (select 1 from access_grants a where a.user_id = u and a.revoked_at is null
                and a.starts_at <= now() and (a.ends_at is null or a.ends_at > now()))
$$;

create or replace function my_allowance() returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'subscribed', exists (select 1 from subscriptions where user_id = auth.uid() and active_until > now()),
    'gift_until', case when gift_until(auth.uid()) = 'infinity' then 'forever' else gift_until(auth.uid())::text end,
    'prize_until', (select max(ends_at) from prize_passes where user_id = auth.uid() and ends_at > now()),
    'free_per_day', config_int('free_daily_starts'),
    'free_used_today', (select count(*) from games where started_by = auth.uid() and paid_with = 'free' and started_at >= local_day_start(auth.uid())),
    'credits', coalesce((select balance from puzzle_credits where user_id = auth.uid()), 0)
  )
$$;

alter table games drop constraint games_paid_with_check;
alter table games add constraint games_paid_with_check check (paid_with in ('free', 'subscription', 'gift', 'prize', 'credit'));

create or replace function start_game(g uuid default null, want_size int default null, want_difficulty text default null, want_puzzle uuid default null)
returns games
language plpgsql security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  allowance jsonb;
  paid text;
  pz uuid;
  gm games;
begin
  if me is null then raise exception 'not_signed_in'; end if;
  if g is not null and not is_member(g, me) then raise exception 'not_a_member'; end if;
  perform pg_advisory_xact_lock(hashtext(me::text));

  if want_puzzle is not null then
    if not exists (select 1 from puzzles where id = want_puzzle and published) then raise exception 'no_puzzle_available'; end if;
    if seen_by_players(want_puzzle, g, me) then raise exception 'puzzle_already_seen'; end if;
    pz := want_puzzle;
  else
    select p.id into pz from puzzles p
    where p.published
      and (want_size is null or p.size = want_size)
      and (want_difficulty is null or difficulty_level(coalesce(p.difficulty_score, 5)) = want_difficulty)
      and not seen_by_players(p.id, g, me)
    order by random() limit 1;
    if pz is null then raise exception 'no_puzzle_available'; end if;
  end if;

  allowance := my_allowance();
  if (allowance ->> 'subscribed')::boolean then
    paid := 'subscription';
  elsif allowance ->> 'gift_until' is not null then
    paid := 'gift';
  elsif allowance ->> 'prize_until' is not null then
    paid := 'prize';
  elsif (allowance ->> 'free_used_today')::int < (allowance ->> 'free_per_day')::int then
    paid := 'free';
  elsif (allowance ->> 'credits')::int > 0 then
    paid := 'credit';
  else
    raise exception 'daily_limit_reached';
  end if;
  if paid = 'credit' then
    update puzzle_credits set balance = balance - 1, updated_at = now() where user_id = me;
  end if;
  insert into games (puzzle_id, group_id, started_by, paid_with)
  values (pz, g, me, paid) returning * into gm;
  return gm;
end $$;

-- ---------------------------------------------------------------- bans

alter table profiles add column banned_at timestamptz, add column ban_reason text;

create function is_banned(u uuid default auth.uid()) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select banned_at is not null from profiles where id = u), false)
$$;

-- Runs before every API request (see the role setting below). A banned account
-- is also signed out and can't sign in again, so this covers the minutes until
-- its current sign-in token runs out.
create function check_request() returns void
language plpgsql stable security definer set search_path = public as $$
begin
  if auth.uid() is not null and is_banned(auth.uid()) then
    raise exception 'account_suspended';
  end if;
end $$;
grant execute on function check_request() to anon, authenticated;
alter role authenticator set pgrst.db_pre_request = 'public.check_request';
notify pgrst, 'reload config';

-- Banned players leave the boards and can't win prizes.
create or replace function leaderboard(scope text, wk date default null)
returns table (rank bigint, user_id uuid, display_name text, region text, points bigint, is_me boolean)
language sql stable security definer set search_path = public as $$
  with me as (select id from profiles where id = auth.uid()),
  week as (select coalesce(wk, current_week()) as w),
  homes as (
    select h.* from weekly_home_regions((select w from week)) h
    join profiles p on p.id = h.user_id where p.banned_at is null
  ),
  board_region as (select my_board_region((select w from week)) as r),
  pool as (
    select h.user_id, h.region, h.total from homes h, me
    where case scope
      when 'global' then true
      when 'region' then h.region = (select r from board_region)
      when 'friends' then h.user_id = me.id or are_friends(h.user_id, me.id)
      else false end
    union all
    select me.id, null, 0 from me where not exists (select 1 from homes h where h.user_id = me.id)
  ),
  ranked as (select rank() over (order by p.total desc) as rank, p.* from pool p)
  select r.rank, r.user_id, pr.display_name, coalesce(r.region, pr.region), r.total, r.user_id = (select id from me)
  from ranked r join profiles pr on pr.id = r.user_id
  where r.rank <= 100 or r.user_id = (select id from me)
  order by r.rank, pr.display_name
$$;

create or replace function award_weekly_prizes(at timestamptz default now()) returns int
language plpgsql security definer set search_path = public as $$
declare
  awarded int := 0;
  rg regions;
  wk date;
  month_start date;
  winner record;
  start_at timestamptz;
begin
  perform settle_events(null, at);
  for rg in select * from regions loop
    month_start := date_trunc('month', at at time zone rg.time_zone)::date;
    for wk in
      select distinct s.week from score_events s
      where s.region = rg.code and s.settled
        and s.week < week_of(at, rg.time_zone)
        and s.week >= week_of(at, rg.time_zone) - 28
      order by 1
    loop
      continue when exists (select 1 from prize_passes where week = wk and region = rg.code);
      for winner in
        with eligible as (
          select h.user_id, h.total from weekly_home_regions(wk) h
          join profiles p on p.id = h.user_id
          where h.region = rg.code and h.total > 0 and p.banned_at is null
            and not exists (
              select 1 from prize_passes pp
              where pp.user_id = h.user_id
                and date_trunc('month', pp.awarded_at at time zone rg.time_zone)::date = month_start
            )
        )
        select e.user_id, e.total from eligible e where e.total = (select max(total) from eligible)
      loop
        select greatest(at, coalesce(max(ends_at), at)) into start_at from prize_passes where user_id = winner.user_id;
        insert into prize_passes (week, region, user_id, points, starts_at, ends_at, awarded_at)
        values (wk, rg.code, winner.user_id, winner.total, start_at, start_at + make_interval(days => config_int('prize_days')), at);
        awarded := awarded + 1;
      end loop;
    end loop;
  end loop;
  return awarded;
end $$;

-- Ban: signs them out everywhere, blocks signing in, takes them out of their
-- groups (handing ownership on, as when someone leaves), and hides them from
-- the boards. Unban lets them sign in again; they rejoin groups by invite.
create function admin_ban(u uuid, reason text) returns void
language plpgsql security definer set search_path = public as $$
declare
  g uuid;
  next_owner uuid;
begin
  perform require_admin();
  if u = auth.uid() then raise exception 'cannot_ban_self'; end if;
  if is_admin(u) then raise exception 'cannot_ban_admin'; end if;
  if coalesce(trim(reason), '') = '' then raise exception 'reason_required'; end if;
  update profiles set banned_at = now(), ban_reason = trim(reason) where id = u and banned_at is null;
  if not found then raise exception 'already_banned_or_missing'; end if;
  update auth.users set banned_until = now() + interval '100 years' where id = u; -- the sign-in service can't read 'infinity'
  delete from auth.refresh_tokens where user_id = u::text;
  delete from auth.sessions where user_id = u;
  for g in select group_id from group_members where user_id = u loop
    if exists (select 1 from groups where id = g and owner_id = u) then
      next_owner := most_active_member(g, u);
      if next_owner is null then
        delete from groups where id = g;
        continue;
      end if;
      update groups set owner_id = next_owner where id = g;
    end if;
    delete from group_members where group_id = g and user_id = u;
  end loop;
  perform log_admin_action(u, 'ban', jsonb_build_object('reason', trim(reason)));
end $$;

create function admin_unban(u uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform require_admin();
  update profiles set banned_at = null, ban_reason = null where id = u and banned_at is not null;
  if not found then raise exception 'not_banned'; end if;
  update auth.users set banned_until = null where id = u;
  perform log_admin_action(u, 'unban');
end $$;

-- ---------------------------------------------------------------- giving things

-- Free unlimited puzzles for some days, or with no end (days null). Extra days
-- are added after any free access they already have.
create function admin_give_access(u uuid, days int default null, note text default null) returns access_grants
language plpgsql security definer set search_path = public as $$
declare
  current_end timestamptz := gift_until(u);
  r access_grants;
begin
  perform require_admin();
  if not exists (select 1 from profiles where id = u) then raise exception 'no_such_account'; end if;
  if days is not null and days < 1 then raise exception 'days_must_be_positive'; end if;
  if current_end = 'infinity' then raise exception 'already_unlimited'; end if;
  insert into access_grants (user_id, starts_at, ends_at, note, granted_by)
  values (u, coalesce(current_end, now()), case when days is null then null else coalesce(current_end, now()) + make_interval(days => days) end, nullif(trim(note), ''), auth.uid())
  returning * into r;
  perform log_admin_action(u, 'give_access', jsonb_build_object('days', days, 'note', nullif(trim(note), ''), 'until', r.ends_at));
  return r;
end $$;

create function admin_end_access(u uuid) returns int
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  perform require_admin();
  update access_grants set revoked_at = now()
  where user_id = u and revoked_at is null and (ends_at is null or ends_at > now());
  get diagnostics n = row_count;
  if n = 0 then raise exception 'no_free_access'; end if;
  perform log_admin_action(u, 'end_access');
  return n;
end $$;

create function admin_give_credits(u uuid, n int) returns int
language plpgsql security definer set search_path = public as $$
declare bal int;
begin
  perform require_admin();
  if n is null or n < 1 or n > 1000 then raise exception 'credits_out_of_range'; end if;
  insert into puzzle_credits (user_id, balance) values (u, n)
  on conflict (user_id) do update set balance = puzzle_credits.balance + n, updated_at = now()
  returning balance into bal;
  perform log_admin_action(u, 'give_credits', jsonb_build_object('credits', n));
  return bal;
end $$;

-- ---------------------------------------------------------------- usage

-- Puzzles someone took part in: started, or filled in at least one square.
create function games_played_by(u uuid)
returns table (game_id uuid, at timestamptz, started boolean, paid_with text, solved boolean)
language sql stable security definer set search_path = public as $$
  select gm.id, gm.started_at, gm.started_by = u, case when gm.started_by = u then gm.paid_with end, gm.completed_at is not null
  from games gm
  where gm.started_by = u or exists (select 1 from game_cells c where c.game_id = gm.id and c.filled_by = u)
$$;

-- One account's puzzles per day (last 14), week (12), month (12) or year (5),
-- on the admin's clock. "started" uses up their allowance; "joined" is free.
create function admin_user_usage(u uuid, period text default 'day', tz text default 'UTC')
returns table (bucket date, started bigint, joined bigint, solved bigint, free bigint, paid bigint)
language plpgsql stable security definer set search_path = public as $$
declare
  unit text := case period when 'day' then 'day' when 'week' then 'week' when 'month' then 'month' when 'year' then 'year' end;
  n int := case period when 'day' then 14 when 'week' then 12 when 'month' then 12 when 'year' then 5 end;
  zone text := case when is_time_zone(tz) then tz else 'UTC' end;
  now_local date := (now() at time zone zone)::date;
begin
  perform require_admin();
  if unit is null then raise exception 'bad_period'; end if;
  return query
  with buckets as (
    select date_trunc(unit, now_local - make_interval(days => 0) - (i || ' ' || unit)::interval)::date as b
    from generate_series(0, n - 1) i
  ),
  played as (select date_trunc(unit, (p.at at time zone zone))::date as b, p.* from games_played_by(u) p)
  select bk.b,
    count(p.game_id) filter (where p.started),
    count(p.game_id) filter (where not p.started),
    count(p.game_id) filter (where p.solved),
    count(p.game_id) filter (where p.paid_with = 'free'),
    count(p.game_id) filter (where p.started and p.paid_with <> 'free')
  from buckets bk left join played p on p.b = bk.b
  group by bk.b order by bk.b desc;
end $$;

-- Everything support needs about one account.
create function admin_user_detail(u uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare out jsonb;
begin
  perform require_admin();
  select jsonb_build_object(
    'id', p.id,
    'display_name', p.display_name,
    'email', au.email,
    'friend_code', p.friend_code,
    'time_zone', p.time_zone,
    'region', p.region,
    'joined_at', p.created_at,
    'last_sign_in_at', au.last_sign_in_at,
    'is_admin', is_admin(p.id),
    'banned_at', p.banned_at,
    'ban_reason', p.ban_reason,
    'subscription_until', (select active_until from subscriptions s where s.user_id = p.id and active_until > now()),
    'subscription_source', (select source from subscriptions s where s.user_id = p.id and active_until > now()),
    'gift_until', case when gift_until(p.id) = 'infinity' then 'forever' else gift_until(p.id)::text end,
    'prize_until', (select max(ends_at) from prize_passes pp where pp.user_id = p.id and ends_at > now()),
    'credits', coalesce((select balance from puzzle_credits c where c.user_id = p.id), 0),
    'free_used_today', (select count(*) from games where started_by = p.id and paid_with = 'free' and started_at >= local_day_start(p.id)),
    'free_per_day', config_int('free_daily_starts'),
    'groups', (select count(*) from group_members where user_id = p.id),
    'friends', (select count(*) from friendships where user_a = p.id or user_b = p.id),
    'totals', (select jsonb_build_object(
        'started', count(*) filter (where started),
        'joined', count(*) filter (where not started),
        'solved', count(*) filter (where solved))
      from games_played_by(p.id)),
    'actions', coalesce((select jsonb_agg(jsonb_build_object('action', a.action, 'details', a.details, 'at', a.created_at, 'by', ad.display_name) order by a.created_at desc)
      from (select * from admin_actions where target_id = p.id order by created_at desc limit 20) a
      left join profiles ad on ad.id = a.admin_id), '[]')
  ) into out
  from profiles p join auth.users au on au.id = p.id
  where p.id = u;
  if out is null then raise exception 'no_such_account'; end if;
  return out;
end $$;

-- Accounts, busiest first for the chosen period (today / this week / month /
-- year / all time, on the admin's clock). Search matches name, email or friend code.
create function admin_users(search text default '', period text default 'week', tz text default 'UTC', lim int default 50, skip int default 0)
returns table (id uuid, display_name text, email text, joined_at timestamptz, started bigint, joined bigint, solved bigint, plan text, banned boolean, is_admin boolean)
language plpgsql stable security definer set search_path = public as $$
declare
  zone text := case when is_time_zone(tz) then tz else 'UTC' end;
  since timestamptz := case period
    when 'day' then date_trunc('day', now() at time zone zone) at time zone zone
    when 'week' then date_trunc('week', now() at time zone zone) at time zone zone
    when 'month' then date_trunc('month', now() at time zone zone) at time zone zone
    when 'year' then date_trunc('year', now() at time zone zone) at time zone zone
    else '-infinity' end;
  q text := '%' || lower(trim(coalesce(search, ''))) || '%';
begin
  perform require_admin();
  return query
  select p.id, p.display_name, au.email::text, p.created_at,
    coalesce(u.started, 0), coalesce(u.joined, 0), coalesce(u.solved, 0),
    case
      when exists (select 1 from subscriptions s where s.user_id = p.id and s.active_until > now()) then 'subscribed'
      when gift_until(p.id) is not null then 'free access'
      when exists (select 1 from prize_passes pp where pp.user_id = p.id and pp.ends_at > now()) then 'prize week'
      else 'free' end,
    p.banned_at is not null, is_admin(p.id)
  from profiles p
  join auth.users au on au.id = p.id
  left join lateral (
    select count(*) filter (where g.started) as started, count(*) filter (where not g.started) as joined, count(*) filter (where g.solved) as solved
    from games_played_by(p.id) g where g.at >= since
  ) u on true
  where lower(p.display_name) like q or lower(au.email) like q or lower(p.friend_code) like q
  order by coalesce(u.started, 0) + coalesce(u.joined, 0) desc, p.created_at desc
  limit least(lim, 200) offset skip;
end $$;

-- Totals for the dashboard.
create function admin_overview(tz text default 'UTC') returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  zone text := case when is_time_zone(tz) then tz else 'UTC' end;
  out jsonb;
begin
  perform require_admin();
  with starts as (
    select unit, date_trunc(unit, now() at time zone zone) at time zone zone as since
    from unnest(array['day', 'week', 'month', 'year']) unit
  )
  select jsonb_build_object(
    'accounts', (select count(*) from profiles),
    'banned', (select count(*) from profiles where banned_at is not null),
    'subscribed', (select count(*) from subscriptions where active_until > now()),
    'free_access', (select count(distinct user_id) from access_grants where revoked_at is null and starts_at <= now() and (ends_at is null or ends_at > now())),
    'open_tickets', (select count(*) from support_tickets where status = 'open'),
    'periods', (select jsonb_object_agg(s.unit, jsonb_build_object(
        'new_accounts', (select count(*) from profiles where created_at >= s.since),
        'active_players', (select count(distinct x.u) from (
            select started_by as u from games where started_at >= s.since
            union select filled_by from game_cells where updated_at >= s.since and filled_by is not null) x),
        'puzzles_started', (select count(*) from games where started_at >= s.since),
        'puzzles_solved', (select count(*) from games where completed_at >= s.since),
        'paid_starts', (select count(*) from games where started_at >= s.since and paid_with <> 'free'),
        'new_puzzles_made', (select count(*) from puzzle_requests where status = 'done' and updated_at >= s.since)))
      from starts s)
  ) into out;
  return out;
end $$;

-- ---------------------------------------------------------------- support

create table support_tickets (
  id bigint generated always as identity primary key,
  user_id uuid not null references profiles on delete cascade,
  subject text not null check (char_length(trim(subject)) between 1 and 120),
  status text not null default 'open' check (status in ('open', 'closed')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index on support_tickets (status, updated_at desc);
create table support_messages (
  id bigint generated always as identity primary key,
  ticket_id bigint not null references support_tickets on delete cascade,
  author_id uuid references profiles on delete set null,
  from_staff boolean not null default false,
  body text not null check (char_length(trim(body)) between 1 and 4000),
  created_at timestamptz not null default now()
);
create index on support_messages (ticket_id, created_at);
alter table support_tickets enable row level security;
alter table support_messages enable row level security;
create policy "own tickets, or admin" on support_tickets for select to authenticated
  using (user_id = auth.uid() or is_admin());
create policy "messages on own tickets, or admin" on support_messages for select to authenticated
  using (is_admin() or exists (select 1 from support_tickets t where t.id = ticket_id and t.user_id = auth.uid()));
alter publication supabase_realtime add table support_tickets, support_messages;

-- Players can't send links (same rule as chat); support staff can.
create function reject_links_in_support() returns trigger
language plpgsql as $$
begin
  if not new.from_staff and contains_link(new.body) then raise exception 'links_not_allowed'; end if;
  return new;
end $$;
create trigger support_messages_no_links before insert on support_messages for each row execute function reject_links_in_support();

create function contact_support(subject text, body text) returns support_tickets
language plpgsql security definer set search_path = public as $$
declare t support_tickets;
begin
  if auth.uid() is null then raise exception 'not_signed_in'; end if;
  if contains_link(subject) then raise exception 'links_not_allowed'; end if;
  if (select count(*) from support_tickets where user_id = auth.uid() and created_at > now() - interval '1 day') >= 5 then
    raise exception 'too_many_tickets';
  end if;
  insert into support_tickets (user_id, subject) values (auth.uid(), trim(subject)) returning * into t;
  insert into support_messages (ticket_id, author_id, body) values (t.id, auth.uid(), trim(body));
  return t;
end $$;

-- Reply to a ticket: the player (reopens it) or an admin (as Support).
create function reply_support(ticket bigint, body text) returns void
language plpgsql security definer set search_path = public as $$
declare
  t support_tickets;
  staff boolean := is_admin();
begin
  select * into t from support_tickets where id = ticket;
  if not found or (t.user_id <> auth.uid() and not staff) then raise exception 'no_such_ticket'; end if;
  staff := staff and t.user_id <> auth.uid(); -- an admin writing on their own ticket is a player there
  insert into support_messages (ticket_id, author_id, from_staff, body) values (ticket, auth.uid(), staff, trim(body));
  update support_tickets set updated_at = now(), status = case when staff then status else 'open' end where id = ticket;
  if staff then perform log_admin_action(t.user_id, 'support_reply', jsonb_build_object('ticket', ticket)); end if;
end $$;

create function set_ticket_status(ticket bigint, new_status text) returns void
language plpgsql security definer set search_path = public as $$
declare t support_tickets;
begin
  select * into t from support_tickets where id = ticket;
  if not found or (t.user_id <> auth.uid() and not is_admin()) then raise exception 'no_such_ticket'; end if;
  if new_status not in ('open', 'closed') then raise exception 'bad_status'; end if;
  update support_tickets set status = new_status, updated_at = now() where id = ticket;
end $$;

-- The inbox: tickets with who sent them and the latest message.
create function admin_tickets(want_status text default 'open', for_user uuid default null)
returns table (id bigint, user_id uuid, display_name text, email text, subject text, status text, updated_at timestamptz, last_body text, last_from_staff boolean, messages bigint)
language plpgsql stable security definer set search_path = public as $$
begin
  perform require_admin();
  return query
  select t.id, t.user_id, p.display_name, au.email::text, t.subject, t.status, t.updated_at, m.body, m.from_staff,
    (select count(*) from support_messages x where x.ticket_id = t.id)
  from support_tickets t
  join profiles p on p.id = t.user_id
  join auth.users au on au.id = t.user_id
  left join lateral (select body, from_staff from support_messages x where x.ticket_id = t.id order by x.created_at desc limit 1) m on true
  where (want_status = 'all' or t.status = want_status) and (for_user is null or t.user_id = for_user)
  order by t.updated_at desc
  limit 200;
end $$;

-- ---------------------------------------------------------------- permissions

revoke execute on function is_admin(uuid), require_admin(), log_admin_action(uuid, text, jsonb), gift_until(uuid),
  is_banned(uuid), games_played_by(uuid) from public, anon, authenticated;
grant execute on function am_i_admin(), admin_ban(uuid, text), admin_unban(uuid), admin_give_access(uuid, int, text),
  admin_end_access(uuid), admin_give_credits(uuid, int), admin_user_usage(uuid, text, text), admin_user_detail(uuid),
  admin_users(text, text, text, int, int), admin_overview(text), contact_support(text, text), reply_support(bigint, text),
  set_ticket_status(bigint, text), admin_tickets(text, uuid), my_allowance(), start_game(uuid, int, text, uuid), leaderboard(text, date)
  to authenticated;
-- RLS policies call is_admin() as the signed-in user.
grant execute on function is_admin(uuid) to authenticated;
