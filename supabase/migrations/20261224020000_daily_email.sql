-- Daily puzzle email, opt-in only. Offered as a checkbox at the bottom of the
-- "Solved!" card (and in Notification settings). At 8 a.m. in each person's
-- own time zone, the email worker (scripts/email-worker.mjs) sends "Today's
-- daily puzzle is ready" with their streak, unless they've already started
-- today's daily. Every email has a one-click unsubscribe link.

alter table notification_prefs
  add column daily_email boolean not null default false,
  add column daily_email_since timestamptz,
  add column daily_email_last date,
  add column daily_email_token uuid not null default gen_random_uuid();
create unique index notification_prefs_email_token on notification_prefs (daily_email_token);

insert into app_config (key, value) values ('daily_email_hour', '8') on conflict do nothing;

-- Turn the daily email on or off for yourself.
create function set_daily_email(enabled boolean) returns boolean
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'not_signed_in'; end if;
  perform my_notification_prefs();
  update notification_prefs
  set daily_email = enabled,
      daily_email_since = case when enabled and not daily_email then now() else daily_email_since end,
      -- Turning it on after 8 a.m. shouldn't send one straight away.
      daily_email_last = case when enabled and not daily_email
        then (now() at time zone coalesce((select time_zone from profiles where id = auth.uid()), 'UTC'))::date
        else daily_email_last end,
      updated_at = now()
  where user_id = auth.uid();
  return enabled;
end $$;

-- The unsubscribe link in each email (works without signing in).
create function unsubscribe_daily_email(token uuid) returns boolean
language plpgsql security definer set search_path = public as $$
begin
  update notification_prefs set daily_email = false, updated_at = now() where daily_email_token = token;
  return found;
end $$;

-- For the email worker: who's due today's email. Marks them sent for their
-- local date in the same step, so two workers never send twice.
create function claim_daily_emails(max_rows int default 100)
returns table (user_id uuid, email text, display_name text, current_streak int, played_today boolean, token uuid, local_day date)
language plpgsql security definer set search_path = public as $$
declare hour int := coalesce(config_int('daily_email_hour'), 8);
begin
  return query
  with due as (
    select np.user_id, (now() at time zone coalesce(p.time_zone, 'UTC')) as local_now
    from notification_prefs np
    join profiles p on p.id = np.user_id
    where np.daily_email and p.banned_at is null
    for update of np skip locked
  ), picked as (
    select d.user_id, d.local_now::date as day
    from due d
    join auth.users au on au.id = d.user_id and au.email is not null and au.email_confirmed_at is not null
    where extract(hour from d.local_now) >= hour
      and (select n.daily_email_last from notification_prefs n where n.user_id = d.user_id) is distinct from d.local_now::date
      and coalesce((select n.daily_email_last from notification_prefs n where n.user_id = d.user_id), '-infinity'::date) < d.local_now::date
      and not exists (select 1 from games g where g.started_by = d.user_id and g.daily = d.local_now::date)
    limit max_rows
  ), marked as (
    update notification_prefs n set daily_email_last = pk.day from picked pk where n.user_id = pk.user_id
    returning n.user_id, n.daily_email_token, pk.day
  )
  select m.user_id, au.email::text, p.display_name, s.current_streak, s.played_today, m.daily_email_token, m.day
  from marked m
  join auth.users au on au.id = m.user_id
  join profiles p on p.id = m.user_id
  cross join lateral streaks(m.user_id) s;
end $$;

revoke execute on function set_daily_email(boolean), unsubscribe_daily_email(uuid), claim_daily_emails(int) from public, anon, authenticated;
grant execute on function set_daily_email(boolean) to authenticated;
grant execute on function unsubscribe_daily_email(uuid) to anon, authenticated;
grant execute on function claim_daily_emails(int) to service_role;
