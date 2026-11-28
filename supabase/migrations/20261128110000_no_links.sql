-- For safety, chat is text only: no links. The same rule covers display
-- names and group names, which appear in chat. Emojis are fine.

create function contains_link(t text) returns boolean
language sql immutable as $$
  select t is not null and (
    t ~* '[a-z][a-z0-9+.-]*://'                       -- https://, ftp://, any scheme://
    or t ~* '\m(www|ftp)\.'                            -- www.example
    or t ~* '\m(mailto|javascript):'                   -- other link types
    or t ~* '\mdata:[a-z]+/'                           -- data:image/png...
    or t ~* '\m(tel|sms):\+?[0-9]'                     -- tel:+1555...
    -- web addresses ending in a domain that isn't also an everyday word
    or t ~* '[a-z0-9-]+\.(com|net|org|edu|gov|io|ly|gg|app|tv|xyz|info|biz|uk|ru|cn|link|site|online|live|gl|ai|dev|page|shop|store|club|top|tk|ml|ga|cf|gq|wtf|lol|chat|social|network)\M'
    -- endings that are also words (so, it, me, to...) only count in lowercase,
    -- so "Thanks.So fun" (a missing space) isn't mistaken for a link
    or t ~ '[a-z0-9-]+\.(co|me|us|ca|de|to|be|in|au|fr|jp|es|it|nl|cc|ws|fm|im|sh|so|vc|fun)\M'
    or t ~* '\m[a-z0-9-]+\s*(\(|\[)?\s*dot\s*(\)|\])?\s*(com|net|org|io|co|gg|ly|me)\M' -- "example dot com"
  )
$$;

-- One check per table (a shared function can't refer to fields only some tables have).
create function reject_links_in_message() returns trigger
language plpgsql as $$
begin
  if contains_link(new.body) then raise exception 'links_not_allowed'; end if;
  return new;
end $$;

create function reject_links_in_display_name() returns trigger
language plpgsql as $$
begin
  if contains_link(new.display_name) then raise exception 'links_not_allowed_in_name'; end if;
  return new;
end $$;

create function reject_links_in_group_name() returns trigger
language plpgsql as $$
begin
  if contains_link(new.name) then raise exception 'links_not_allowed_in_name'; end if;
  return new;
end $$;

create trigger messages_no_links before insert or update on messages for each row execute function reject_links_in_message();
create trigger profiles_no_links before insert or update of display_name on profiles for each row execute function reject_links_in_display_name();
create trigger groups_no_links before insert or update of name on groups for each row execute function reject_links_in_group_name();
