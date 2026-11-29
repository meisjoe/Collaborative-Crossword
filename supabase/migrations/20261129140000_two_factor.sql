-- Two-factor authentication with an authenticator app (TOTP), from the sign-in
-- service. Once someone turns it on, a sign-in (password or emailed code) only
-- counts after they also enter an app code; the token then says aal2. Until
-- then the API refuses everything except using a recovery code.
-- Admins must have it on to use any admin tool.

create function has_two_factor(u uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from auth.mfa_factors where user_id = u and status = 'verified')
$$;

create function passed_two_factor() returns boolean
language sql stable as $$
  select coalesce(auth.jwt() ->> 'aal', '') = 'aal2'
$$;

-- Before every API request: banned accounts, and sessions still waiting for
-- their second step (they may only use a recovery code).
create or replace function check_request() returns void
language plpgsql stable security definer set search_path = public as $$
declare me uuid := auth.uid();
begin
  if me is null then return; end if;
  if is_banned(me) then raise exception 'account_suspended'; end if;
  if not passed_two_factor() and has_two_factor(me)
     and coalesce(current_setting('request.path', true), '') <> '/rpc/use_recovery_code' then
    raise exception 'two_factor_required';
  end if;
end $$;

-- Admin tools need two-factor on and passed this session.
create or replace function require_admin() returns void
language plpgsql stable security definer set search_path = public as $$
begin
  if not is_admin() then raise exception 'not_admin'; end if;
  if not has_two_factor(auth.uid()) or not passed_two_factor() then raise exception 'admin_needs_two_factor'; end if;
end $$;


-- ---------------------------------------------------------------- recovery codes

-- Ten one-time codes for when the phone with the authenticator app is lost.
-- Only their hashes are kept; each code is shown once, when made.
create table mfa_recovery_codes (
  user_id uuid not null references auth.users on delete cascade,
  code_hash text not null,
  used_at timestamptz,
  created_at timestamptz not null default now(),
  primary key (user_id, code_hash)
);
alter table mfa_recovery_codes enable row level security; -- no policies

create table mfa_recovery_attempts (
  user_id uuid not null references auth.users on delete cascade,
  at timestamptz not null default now()
);
create index on mfa_recovery_attempts (user_id, at);
alter table mfa_recovery_attempts enable row level security;

create function recovery_hash(code text) returns text
language sql immutable as $$
  select encode(sha256(convert_to(upper(regexp_replace(code, '[^A-Za-z0-9]', '', 'g')), 'UTF8')), 'hex')
$$;

-- New codes (replacing any old ones). Needs two-factor passed this session.
create function new_recovery_codes() returns text[]
language plpgsql security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  codes text[] := '{}';
  c text;
begin
  if me is null then raise exception 'not_signed_in'; end if;
  if not has_two_factor(me) or not passed_two_factor() then raise exception 'two_factor_required'; end if;
  delete from mfa_recovery_codes where user_id = me;
  for i in 1..10 loop
    c := new_code(5) || '-' || new_code(5); -- e.g. K7PQM-2XWRA (no 0/O/1/I/L)
    insert into mfa_recovery_codes (user_id, code_hash) values (me, recovery_hash(c));
    codes := codes || c;
  end loop;
  return codes;
end $$;

create function my_security_status() returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'two_factor', has_two_factor(auth.uid()),
    'recovery_codes_left', (select count(*) from mfa_recovery_codes where user_id = auth.uid() and used_at is null),
    'is_admin', is_admin()
  )
$$;

-- Lost the app: a recovery code turns two-factor off so they can get in and
-- set it up again. Returns false for a wrong code (not an error, so the try
-- is still counted). 10 tries an hour.
create function use_recovery_code(code text) returns boolean
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid();
begin
  if me is null then raise exception 'not_signed_in'; end if;
  if (select count(*) from mfa_recovery_attempts where user_id = me and at > now() - interval '1 hour') >= 10 then
    raise exception 'too_many_attempts';
  end if;
  insert into mfa_recovery_attempts (user_id) values (me);
  update mfa_recovery_codes set used_at = now()
  where user_id = me and code_hash = recovery_hash(code) and used_at is null;
  if not found then return false; end if;
  delete from auth.mfa_factors where user_id = me;
  return true;
end $$;

-- Turning two-factor off (or a reset) clears the recovery codes.
create function clear_recovery_codes() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if not has_two_factor(old.user_id) then
    delete from mfa_recovery_codes where user_id = old.user_id;
  end if;
  return old;
end $$;
create trigger clear_recovery_codes after delete on auth.mfa_factors for each row execute function clear_recovery_codes();

-- Support: turn off someone's two-factor after checking it's really them.
create function admin_reset_two_factor(u uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform require_admin();
  if not has_two_factor(u) then raise exception 'no_two_factor'; end if;
  delete from auth.mfa_factors where user_id = u;
  perform log_admin_action(u, 'reset_two_factor');
end $$;

-- Show two-factor on the admin account page.
create or replace function admin_user_detail(u uuid) returns jsonb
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
    'two_factor', has_two_factor(p.id),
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

revoke execute on function has_two_factor(uuid), recovery_hash(text) from public, anon, authenticated;
grant execute on function passed_two_factor(), my_security_status(), new_recovery_codes(), use_recovery_code(text), admin_reset_two_factor(uuid) to authenticated;

-- Support conversations: admins see and answer them only with two-factor passed too.
create function is_active_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select is_admin() and has_two_factor(auth.uid()) and passed_two_factor()
$$;
grant execute on function is_active_admin() to authenticated;

drop policy "own tickets, or admin" on support_tickets;
drop policy "messages on own tickets, or admin" on support_messages;
create policy "own tickets, or admin" on support_tickets for select to authenticated
  using (user_id = auth.uid() or is_active_admin());
create policy "messages on own tickets, or admin" on support_messages for select to authenticated
  using (is_active_admin() or exists (select 1 from support_tickets t where t.id = ticket_id and t.user_id = auth.uid()));

create or replace function reply_support(ticket bigint, body text) returns void
language plpgsql security definer set search_path = public as $$
declare
  t support_tickets;
  staff boolean := is_active_admin();
begin
  select * into t from support_tickets where id = ticket;
  if not found or (t.user_id <> auth.uid() and not staff) then raise exception 'no_such_ticket'; end if;
  staff := staff and t.user_id <> auth.uid(); -- an admin writing on their own ticket is a player there
  insert into support_messages (ticket_id, author_id, from_staff, body) values (ticket, auth.uid(), staff, trim(body));
  update support_tickets set updated_at = now(), status = case when staff then status else 'open' end where id = ticket;
  if staff then perform log_admin_action(t.user_id, 'support_reply', jsonb_build_object('ticket', ticket)); end if;
end $$;

create or replace function set_ticket_status(ticket bigint, new_status text) returns void
language plpgsql security definer set search_path = public as $$
declare t support_tickets;
begin
  select * into t from support_tickets where id = ticket;
  if not found or (t.user_id <> auth.uid() and not is_active_admin()) then raise exception 'no_such_ticket'; end if;
  if new_status not in ('open', 'closed') then raise exception 'bad_status'; end if;
  update support_tickets set status = new_status, updated_at = now() where id = ticket;
end $$;
