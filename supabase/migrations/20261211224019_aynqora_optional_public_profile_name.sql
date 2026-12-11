-- A public display name is optional, initially empty and never copied from private identity data.
alter table public.ayn_recipient_photo_preferences add column public_name text not null default ''
  constraint ayn_public_name_valid check (char_length(public_name)<=60 and public_name=btrim(public_name) and public_name !~ '[[:cntrl:]]');
grant select(public_name),insert(public_name),update(public_name) on public.ayn_recipient_photo_preferences to authenticated;
