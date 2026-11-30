-- Push notifications.
--
-- Events (a chat message, a new group puzzle, a friend request, ...) add rows
-- to notifications_outbox for each person who wants that kind. The notify
-- worker (scripts/notify-worker.mjs) sends them to the person's phones
-- through Expo's push service. Rules that keep it from getting noisy:
--   * chat: one notification per group at a time, bundled ("3 new messages
--     in Sunday Solvers"), held 30 seconds and at most one every 5 minutes;
--     dropped if you read the chat meanwhile;
--   * a friend solving: only after they've typed 5 letters in a few minutes,
--     at most once per friend per group every 3 hours, and not if you're
--     solving it right then yourself;
--   * nothing for your own actions.

-- ---------------------------------------------------------------- settings

create table notification_prefs (
  user_id uuid primary key references profiles on delete cascade,
  chat boolean not null default true,            -- group chat messages
  friend_solving boolean not null default true,  -- a friend is working on a group puzzle
  new_puzzle boolean not null default true,      -- someone started a group puzzle
  puzzle_done boolean not null default true,     -- a group puzzle was finished (with your points)
  friends boolean not null default true,         -- friend requests and new friends
  added_to_group boolean not null default true,  -- someone added you to a group
  prize boolean not null default true,           -- you won the weekly prize
  puzzle_ready boolean not null default true,    -- a puzzle you asked for is ready
  updated_at timestamptz not null default now()
);
alter table notification_prefs enable row level security;
create policy "own prefs" on notification_prefs for select to authenticated using (user_id = auth.uid());

create function my_notification_prefs() returns notification_prefs
language plpgsql security definer set search_path = public as $$
declare r notification_prefs;
begin
  if auth.uid() is null then raise exception 'not_signed_in'; end if;
  insert into notification_prefs (user_id) values (auth.uid()) on conflict do nothing;
  select * into r from notification_prefs where user_id = auth.uid();
  return r;
end $$;

create function set_notification_pref(kind text, enabled boolean) returns notification_prefs
language plpgsql security definer set search_path = public as $$
declare r notification_prefs;
begin
  if kind not in ('chat', 'friend_solving', 'new_puzzle', 'puzzle_done', 'friends', 'added_to_group', 'prize', 'puzzle_ready') then
    raise exception 'unknown_notification_kind';
  end if;
  perform my_notification_prefs();
  execute format('update notification_prefs set %I = $1, updated_at = now() where user_id = $2', kind) using enabled, auth.uid();
  select * into r from notification_prefs where user_id = auth.uid();
  return r;
end $$;

-- ---------------------------------------------------------------- devices

create table push_tokens (
  token text primary key,
  user_id uuid not null references profiles on delete cascade,
  platform text not null check (platform in ('ios', 'android', 'web')),
  device text,
  updated_at timestamptz not null default now()
);
create index on push_tokens (user_id);
alter table push_tokens enable row level security;

-- A phone hands over its push token after the person allows notifications.
-- A token moves with whoever is signed in on that phone.
create function register_push_token(token text, platform text) returns void
language plpgsql security definer set search_path = public as $$
#variable_conflict use_variable
begin
  if auth.uid() is null then raise exception 'not_signed_in'; end if;
  if token is null or length(token) > 300 then raise exception 'bad_token'; end if;
  insert into push_tokens (token, user_id, platform, device) values (token, auth.uid(), platform, request_device())
  on conflict on constraint push_tokens_pkey do update set user_id = excluded.user_id, platform = excluded.platform, device = excluded.device, updated_at = now();
end $$;

-- Signing out stops notifications to that phone.
create function unregister_push_token(token text) returns void
language sql security definer set search_path = public as $$
  delete from push_tokens where push_tokens.token = unregister_push_token.token and user_id = auth.uid()
$$;

-- ---------------------------------------------------------------- outbox

create table notifications_outbox (
  id bigint generated always as identity primary key,
  user_id uuid not null references profiles on delete cascade,  -- who it's for
  kind text not null,
  group_id uuid references groups on delete cascade,
  about_user uuid references profiles on delete cascade,         -- whose action (for throttling)
  title text not null,
  body text not null,
  data jsonb not null default '{}',                              -- url to open; chat: upto (last message id), count
  status text not null default 'pending' check (status in ('pending', 'sending', 'sent', 'skipped', 'failed')),
  send_after timestamptz not null default now(),
  created_at timestamptz not null default now(),
  sent_at timestamptz,
  error text
);
create index on notifications_outbox (status, send_after);
create index on notifications_outbox (user_id, kind, group_id, created_at desc);
alter table notifications_outbox enable row level security; -- server only

-- Does this person want this kind of notification?
create function wants(u uuid, kind text) returns boolean
language plpgsql stable security definer set search_path = public as $$
declare on_ boolean;
begin
  if exists (select 1 from profiles where id = u and banned_at is not null) then return false; end if;
  execute format('select %I from notification_prefs where user_id = $1', kind) into on_ using u;
  return coalesce(on_, true); -- everything on until changed
end $$;

create function notify(u uuid, kind text, title text, body text, data jsonb default '{}', g uuid default null, about uuid default null, delay interval default '0 seconds')
returns void
language plpgsql security definer set search_path = public as $$
begin
  if u is null or u = auth.uid() or not wants(u, kind) then return; end if; -- never for your own actions
  insert into notifications_outbox (user_id, kind, group_id, about_user, title, body, data, send_after)
  values (u, kind, g, about, title, body, data, now() + delay);
end $$;

create function name_of(u uuid) returns text
language sql stable security definer set search_path = public as $$
  select coalesce((select display_name from profiles where id = u), 'Someone')
$$;

create function level_label(p uuid) returns text
language sql stable security definer set search_path = public as $$
  select initcap(level_of(size, difficulty_score)) from puzzles where id = p
$$;

-- ---------------------------------------------------------------- events

-- 1. Chat: one bundled notification per group, at most every 5 minutes.
create function notify_chat() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  m record;
  gname text := (select name from groups where id = new.group_id);
  who text := name_of(new.user_id);
  pending notifications_outbox;
  last_sent timestamptz;
  n int;
begin
  if new.user_id is null then return new; end if;
  for m in select user_id from group_members where group_id = new.group_id and user_id <> new.user_id loop
    continue when not wants(m.user_id, 'chat');
    select * into pending from notifications_outbox
    where user_id = m.user_id and kind = 'chat' and group_id = new.group_id and status = 'pending'
    order by id desc limit 1;
    if found then
      n := coalesce((pending.data ->> 'count')::int, 1) + 1;
      update notifications_outbox
      set title = gname,
          body = n || ' new messages, latest from ' || who || ': ' || left(new.body, 120),
          data = jsonb_build_object('url', '/group/' || new.group_id, 'upto', new.id, 'count', n)
      where id = pending.id;
    else
      select max(sent_at) into last_sent from notifications_outbox
      where user_id = m.user_id and kind = 'chat' and group_id = new.group_id and status = 'sent';
      insert into notifications_outbox (user_id, kind, group_id, about_user, title, body, data, send_after)
      values (m.user_id, 'chat', new.group_id, new.user_id, gname, who || ': ' || left(new.body, 160),
              jsonb_build_object('url', '/group/' || new.group_id, 'upto', new.id, 'count', 1),
              greatest(now() + interval '30 seconds', coalesce(last_sent + interval '5 minutes', now())));
    end if;
  end loop;
  return new;
end $$;
create trigger messages_notify after insert on messages for each row execute function notify_chat();

-- 2. A friend is solving: their 5th letter within 10 minutes in a group
-- puzzle; once per friend per group per recipient every 3 hours.
create function notify_solving() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  gm games;
  m record;
  recent int;
begin
  if new.user_id is null or new.revealed or new.letter is null or new.offline then return new; end if;
  select * into gm from games where id = new.game_id;
  if gm.group_id is null or gm.completed_at is not null then return new; end if;
  select count(*) into recent from cell_entries
  where game_id = new.game_id and user_id = new.user_id and typed_at > now() - interval '10 minutes';
  if recent <> 5 then return new; end if;
  for m in select user_id from group_members where group_id = gm.group_id and user_id <> new.user_id loop
    -- Not if they're in the puzzle right now themselves.
    continue when exists (select 1 from cell_entries where game_id = new.game_id and user_id = m.user_id and typed_at > now() - interval '5 minutes');
    continue when exists (select 1 from notifications_outbox where user_id = m.user_id and kind = 'friend_solving'
                          and group_id = gm.group_id and about_user = new.user_id and created_at > now() - interval '3 hours');
    perform notify(m.user_id, 'friend_solving', (select name from groups where id = gm.group_id),
                   name_of(new.user_id) || ' is working on the ' || level_label(gm.puzzle_id) || ' puzzle. Jump in?',
                   jsonb_build_object('url', '/game/' || gm.id), gm.group_id, new.user_id);
  end loop;
  return new;
end $$;
create trigger cell_entries_notify after insert on cell_entries for each row execute function notify_solving();

-- 3. New group puzzle. 4. Group puzzle finished (after points settle).
create function notify_games() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  m record;
  gname text;
  pts int;
begin
  if new.group_id is null then return new; end if;
  gname := (select name from groups where id = new.group_id);
  if tg_op = 'INSERT' then
    for m in select user_id from group_members where group_id = new.group_id and user_id <> new.started_by loop
      perform notify(m.user_id, 'new_puzzle', gname,
                     name_of(new.started_by) || ' started a ' || level_label(new.puzzle_id) || ' puzzle.',
                     jsonb_build_object('url', '/game/' || new.id), new.group_id, new.started_by);
    end loop;
  elsif new.completed_at is not null and old.completed_at is null then
    for m in select user_id from group_members where group_id = new.group_id loop
      select coalesce(sum(points), 0) into pts from score_events where game_id = new.id and user_id = m.user_id and settled;
      perform notify(m.user_id, 'puzzle_done', gname,
                     'The ' || level_label(new.puzzle_id) || ' puzzle is solved! You earned ' || pts || ' point' || case when pts = 1 then '' else 's' end || '.',
                     jsonb_build_object('url', '/game/' || new.id), new.group_id);
    end loop;
  end if;
  return new;
end $$;
-- "zz" so it runs after games_settle (triggers fire in name order).
create trigger games_zz_notify after insert or update on games for each row execute function notify_games();

-- 5. Friend requests, and new friends.
create function notify_friend_request() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform notify(new.to_user, 'friends', 'Friend request', name_of(new.from_user) || ' wants to be friends.',
                 jsonb_build_object('url', '/friends'), null, new.from_user);
  return new;
end $$;
create trigger friend_requests_notify after insert on friend_requests for each row execute function notify_friend_request();

create function notify_friendship() returns trigger
language plpgsql security definer set search_path = public as $$
declare other uuid;
begin
  -- Tell whoever didn't make it happen.
  other := case when auth.uid() = new.user_a then new.user_b when auth.uid() = new.user_b then new.user_a end;
  if other is not null then
    perform notify(other, 'friends', 'New friend', 'You and ' || name_of(auth.uid()) || ' are now friends.',
                   jsonb_build_object('url', '/friends'), null, auth.uid());
  end if;
  return new;
end $$;
create trigger friendships_notify after insert on friendships for each row execute function notify_friendship();

-- 6. Added to a group by someone else (not joining yourself, not making it).
create function notify_added() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is not null and auth.uid() <> new.user_id then
    perform notify(new.user_id, 'added_to_group', (select name from groups where id = new.group_id),
                   name_of(auth.uid()) || ' added you to the group.',
                   jsonb_build_object('url', '/group/' || new.group_id), new.group_id, auth.uid());
  end if;
  return new;
end $$;
create trigger group_members_notify after insert on group_members for each row execute function notify_added();

-- 7. Weekly prize.
create function notify_prize() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform notify(new.user_id, 'prize', 'You won this week!',
                 'Top of your region: enjoy a free week of unlimited puzzles.', jsonb_build_object('url', '/leaders'));
  return new;
end $$;
create trigger prize_passes_notify after insert on prize_passes for each row execute function notify_prize();

-- 8. A puzzle you asked for is ready.
create function notify_ready() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.status = 'done' and old.status <> 'done' and new.requested_by is not null then
    perform notify(new.requested_by, 'puzzle_ready', 'Your puzzle is ready',
                   'The new ' || initcap(new.level) || ' puzzle you asked for is ready to play.',
                   jsonb_build_object('url', case when new.group_id is null then '/' else '/group/' || new.group_id end), new.group_id);
  end if;
  return new;
end $$;
create trigger puzzle_requests_notify after update on puzzle_requests for each row execute function notify_ready();

-- ---------------------------------------------------------------- sending

-- For the notify worker (service role): take what's due, with each person's
-- phones. Chat already read since is dropped here; so is anything for
-- someone with no phone registered.
create function claim_notifications(max_rows int default 100)
returns table (id bigint, user_id uuid, kind text, title text, body text, data jsonb, tokens text[])
language plpgsql security definer set search_path = public as $$
begin
  update notifications_outbox o set status = 'skipped', error = 'already read'
  where o.status = 'pending' and o.send_after <= now() and o.kind = 'chat'
    and (select r.last_read_id from group_reads r where r.user_id = o.user_id and r.group_id = o.group_id) >= (o.data ->> 'upto')::bigint;
  update notifications_outbox o set status = 'skipped', error = 'no device'
  where o.status = 'pending' and o.send_after <= now()
    and not exists (select 1 from push_tokens t where t.user_id = o.user_id);
  -- Stuck sends (a worker died) are retried.
  update notifications_outbox o set status = 'pending' where o.status = 'sending' and o.sent_at < now() - interval '10 minutes';
  return query
  with due as (
    select o.id from notifications_outbox o
    where o.status = 'pending' and o.send_after <= now()
    order by o.send_after limit max_rows
    for update skip locked
  )
  update notifications_outbox o set status = 'sending', sent_at = now()
  from due where o.id = due.id
  returning o.id, o.user_id, o.kind, o.title, o.body, o.data,
    array(select t.token from push_tokens t where t.user_id = o.user_id);
end $$;

create function finish_notification(nid bigint, ok boolean, err text default null) returns void
language sql security definer set search_path = public as $$
  update notifications_outbox set status = case when ok then 'sent' else 'failed' end, sent_at = now(), error = err where id = nid
$$;

create function forget_push_token(t text) returns void
language sql security definer set search_path = public as $$ delete from push_tokens where token = t $$;

revoke execute on function claim_notifications(int), finish_notification(bigint, boolean, text), forget_push_token(text),
  notify(uuid, text, text, text, jsonb, uuid, uuid, interval), wants(uuid, text) from public, anon, authenticated;
grant execute on function claim_notifications(int), finish_notification(bigint, boolean, text), forget_push_token(text) to service_role;
grant execute on function my_notification_prefs(), set_notification_pref(text, boolean), register_push_token(text, text), unregister_push_token(text) to authenticated;
