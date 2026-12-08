-- The moderators' queue says which reports the viewer can act on (moderators
-- can't settle reports about themselves or staff at their level or above).

drop function admin_chat_reports(boolean);
create function admin_chat_reports(include_handled boolean default false)
returns table (message_id bigint, body text, sent_at timestamptz, still_there boolean, group_name text,
               reported_user uuid, reported_name text, user_banned boolean, user_open_reports bigint,
               reports bigint, reasons text[], notes text[], reporters text[], first_reported timestamptz,
               status text, handled_by_name text, handled_at timestamptz, can_act boolean)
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
    max(hp.display_name), max(r.handled_at),
    -- Moderators can't act on reports about themselves or other staff at their level or above.
    (r.reported_user is null or staff_rank() >= 3 or (r.reported_user <> auth.uid() and staff_rank(r.reported_user) < staff_rank()))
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

-- Settle every open report on a message: 'remove' deletes the message from the
-- group's chat, 'dismiss' leaves it.
create or replace function admin_handle_chat_report(m bigint, action text) returns void
language plpgsql security definer set search_path = public as $$
declare
  target uuid;
begin
  perform require_staff(2);
  if action not in ('remove', 'dismiss') then raise exception 'bad_action'; end if;
  select reported_user into target from chat_reports where message_id = m limit 1;
  if not found then raise exception 'not_found'; end if;
  -- Moderators can't settle reports about themselves or staff at their level or above.
  if target is not null then perform require_outranks(target); end if;
  update chat_reports set status = case action when 'remove' then 'removed' else 'dismissed' end, handled_by = auth.uid(), handled_at = now()
  where message_id = m and status = 'open';
  if action = 'remove' then delete from messages where id = m; end if;
  perform log_admin_action(target, 'chat_report_' || action, jsonb_build_object('message_id', m));
end $$;

revoke execute on function admin_chat_reports(boolean) from public, anon;
grant execute on function admin_chat_reports(boolean) to authenticated;
