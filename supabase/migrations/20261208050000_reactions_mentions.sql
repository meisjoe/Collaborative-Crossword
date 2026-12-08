-- Chat reactions (a small fixed set of emoji) and @mentions. Mentioning someone
-- by name ("@Sam Lee") sends them a notification right away (their "Mentions"
-- setting), instead of the bundled chat one.

-- ---------------------------------------------------------------- reactions

create table message_reactions (
  message_id bigint not null references messages on delete cascade,
  group_id uuid not null references groups on delete cascade, -- copied from the message, for live updates
  user_id uuid not null references profiles on delete cascade,
  emoji text not null check (emoji in ('👍', '❤️', '😂', '🎉', '😮', '🤔')),
  created_at timestamptz not null default now(),
  primary key (message_id, user_id, emoji)
);
create index message_reactions_group on message_reactions (group_id, message_id);
alter table message_reactions enable row level security;

-- The group comes from the message, whatever the client sends.
create function set_reaction_group() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  new.group_id := (select group_id from messages where id = new.message_id);
  if new.group_id is null then raise exception 'not_found'; end if;
  return new;
end $$;
create trigger message_reactions_group before insert on message_reactions for each row execute function set_reaction_group();

create policy "see reactions in my groups" on message_reactions for select to authenticated using (is_member(group_id));
create policy "react in my groups" on message_reactions for insert to authenticated
  with check (user_id = auth.uid() and is_member((select m.group_id from messages m where m.id = message_id)));
create policy "take back my reactions" on message_reactions for delete to authenticated using (user_id = auth.uid());
revoke all on table message_reactions from anon, authenticated;
grant select, insert, delete on table message_reactions to authenticated;
grant all on table message_reactions to service_role;
alter publication supabase_realtime add table message_reactions;
alter table message_reactions replica identity full; -- deletes say which reaction

-- ---------------------------------------------------------------- mentions

alter table notification_prefs add column mention boolean not null default true; -- someone @mentioned you in chat

create or replace function set_notification_pref(kind text, enabled boolean) returns notification_prefs
language plpgsql security definer set search_path = public as $$
declare r notification_prefs;
begin
  if kind not in ('chat', 'mention', 'friend_solving', 'new_puzzle', 'puzzle_done', 'friends', 'added_to_group', 'prize', 'puzzle_ready') then
    raise exception 'unknown_notification_kind';
  end if;
  perform my_notification_prefs();
  execute format('update notification_prefs set %I = $1, updated_at = now() where user_id = $2', kind) using enabled, auth.uid();
  select * into r from notification_prefs where user_id = auth.uid();
  return r;
end $$;

-- Does this message mention u? "@" then their whole display name, not followed
-- by another letter or digit (so "@Al" doesn't match "@Alex"). Any case.
create function mentions(body text, u uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((
    select body ~* ('@' || regexp_replace(p.display_name, '([.^$*+?()\[\]{}|\\-])', '\\\1', 'g') || '($|[^[:alnum:]])')
    from profiles p where p.id = u and p.display_name <> ''
  ), false)
$$;

-- Chat notifications: mentioned members get one straight away; everyone else
-- gets the usual bundle.
create or replace function notify_chat() returns trigger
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
    if position('@' in new.body) > 0 and mentions(new.body, m.user_id) then
      if wants(m.user_id, 'mention') then
        insert into notifications_outbox (user_id, kind, group_id, about_user, title, body, data)
        values (m.user_id, 'mention', new.group_id, new.user_id, who || ' mentioned you in ' || gname, left(new.body, 160),
                jsonb_build_object('url', '/group/' || new.group_id, 'upto', new.id));
        continue;
      end if;
    end if;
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

revoke execute on function mentions(text, uuid), set_reaction_group() from public, anon, authenticated;
