-- Players can report a chat message (and so the person who sent it). Reports
-- wait in a queue for moderators and admins, who remove the message, dismiss
-- the report, or open the player's account to ban them.

create table chat_reports (
  id bigint generated always as identity primary key,
  message_id bigint,                -- kept after a removed message is deleted
  group_id uuid references groups on delete set null,
  reported_user uuid references profiles on delete cascade,
  reported_by uuid not null references profiles on delete cascade,
  reason text not null check (reason in ('mean', 'inappropriate', 'spam', 'other')),
  note text check (char_length(note) <= 200),
  body text not null,               -- the message as it was when reported
  reported_at timestamptz not null default now(),
  status text not null default 'open' check (status in ('open', 'removed', 'dismissed')),
  handled_by uuid references profiles on delete set null,
  handled_at timestamptz
);
create unique index chat_reports_once on chat_reports (message_id, reported_by) where message_id is not null;
create index chat_reports_open on chat_reports (reported_at) where status = 'open';
create index chat_reports_by on chat_reports (reported_by, reported_at);
alter table chat_reports enable row level security;
-- No direct access: everything goes through the functions below.

-- Deleted (removed) messages disappear live from everyone's chat.
alter table messages replica identity full;

-- Report a message in one of your groups. Reporting it again updates your reason.
create function report_message(m bigint, the_reason text, the_note text default null) returns boolean
language plpgsql security definer set search_path = public as $$
declare
  msg messages;
  n text := nullif(btrim(the_note), '');
begin
  if auth.uid() is null then raise exception 'not_signed_in'; end if;
  select * into msg from messages where id = m;
  if msg.id is null or not is_member(msg.group_id) then raise exception 'not_found'; end if;
  if msg.user_id = auth.uid() then raise exception 'cannot_report_yourself'; end if;
  if contains_link(n) then raise exception 'links_not_allowed'; end if;
  if (select count(*) from chat_reports where reported_by = auth.uid() and reported_at > now() - interval '1 day') >= 20 then
    raise exception 'too_many_reports';
  end if;
  insert into chat_reports (message_id, group_id, reported_user, reported_by, reason, note, body)
  values (m, msg.group_id, msg.user_id, auth.uid(), the_reason, left(n, 200), msg.body)
  on conflict (message_id, reported_by) where message_id is not null
  do update set reason = excluded.reason, note = excluded.note, reported_at = now(), status = 'open', handled_by = null, handled_at = null;
  return true;
end $$;

-- Messages I've reported in this group (so the chat can say so).
create function my_message_reports(g uuid) returns setof bigint
language sql stable security definer set search_path = public as $$
  select message_id from chat_reports where reported_by = auth.uid() and group_id = g and message_id is not null;
$$;

-- The moderators' queue: open reports first, oldest first, grouped by message.
create function admin_chat_reports(include_handled boolean default false)
returns table (message_id bigint, body text, sent_at timestamptz, still_there boolean, group_name text,
               reported_user uuid, reported_name text, user_banned boolean, user_open_reports bigint,
               reports bigint, reasons text[], notes text[], reporters text[], first_reported timestamptz,
               status text, handled_by_name text, handled_at timestamptz)
language plpgsql stable security definer set search_path = public as $$
begin
  perform require_staff(2);
  return query
  select r.message_id, min(r.body), max(m.created_at), bool_or(m.id is not null), max(g.name),
    r.reported_user, max(p.display_name), bool_or(p.banned_at is not null),
    (select count(distinct coalesce(x.message_id, -x.id)) from chat_reports x where x.reported_user = r.reported_user and x.status = 'open'),
    count(*), array_agg(distinct r.reason),
    coalesce(array_agg(r.note) filter (where r.note is not null), '{}'),
    array_agg(distinct rp.display_name),
    min(r.reported_at),
    case when bool_or(r.status = 'open') then 'open' else max(r.status) end,
    max(hp.display_name), max(r.handled_at)
  from chat_reports r
  left join messages m on m.id = r.message_id
  left join groups g on g.id = r.group_id
  left join profiles p on p.id = r.reported_user
  left join profiles rp on rp.id = r.reported_by
  left join profiles hp on hp.id = r.handled_by
  where include_handled or r.status = 'open'
  group by coalesce(r.message_id, -r.id), r.message_id, r.reported_user
  order by bool_or(r.status = 'open') desc, min(r.reported_at)
  limit 200;
end $$;

-- How many messages are waiting (for the badge on Staff tools).
create function admin_open_chat_reports() returns bigint
language plpgsql stable security definer set search_path = public as $$
begin
  perform require_staff(2);
  return (select count(distinct coalesce(message_id, -id)) from chat_reports where status = 'open');
end $$;

-- Settle every open report on a message: 'remove' deletes the message from the
-- group's chat, 'dismiss' leaves it.
create function admin_handle_chat_report(m bigint, action text) returns void
language plpgsql security definer set search_path = public as $$
declare
  target uuid;
begin
  perform require_staff(2);
  if action not in ('remove', 'dismiss') then raise exception 'bad_action'; end if;
  select reported_user into target from chat_reports where message_id = m limit 1;
  if not found then raise exception 'not_found'; end if;
  if target is not null and target <> auth.uid() then perform require_outranks(target); end if;
  update chat_reports set status = case action when 'remove' then 'removed' else 'dismissed' end, handled_by = auth.uid(), handled_at = now()
  where message_id = m and status = 'open';
  if action = 'remove' then delete from messages where id = m; end if;
  perform log_admin_action(target, 'chat_report_' || action, jsonb_build_object('message_id', m));
end $$;

revoke all on table chat_reports from public, anon, authenticated;
revoke execute on function report_message(bigint, text, text), my_message_reports(uuid), admin_chat_reports(boolean),
  admin_open_chat_reports(), admin_handle_chat_report(bigint, text) from public, anon;
grant execute on function report_message(bigint, text, text), my_message_reports(uuid), admin_chat_reports(boolean),
  admin_open_chat_reports(), admin_handle_chat_report(bigint, text) to authenticated;
