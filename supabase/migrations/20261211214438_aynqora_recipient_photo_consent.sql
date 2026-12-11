-- Existing profile photos stay private until the owner enables payer visibility.
create table public.ayn_recipient_photo_preferences (
  user_id uuid primary key references auth.users(id) on delete cascade,
  share_with_payers boolean not null default false,
  lookup_window timestamptz not null default now(),
  lookup_count integer not null default 0 check (lookup_count between 0 and 31)
);
alter table public.ayn_recipient_photo_preferences enable row level security;
revoke all on public.ayn_recipient_photo_preferences from public,anon,authenticated;
grant select(user_id,share_with_payers),insert(user_id,share_with_payers),update(user_id,share_with_payers) on public.ayn_recipient_photo_preferences to authenticated;
grant select,insert,update,delete on public.ayn_recipient_photo_preferences to service_role;
create policy ayn_photo_preferences_read on public.ayn_recipient_photo_preferences for select to authenticated using ((select auth.uid())=user_id);
create policy ayn_photo_preferences_insert on public.ayn_recipient_photo_preferences for insert to authenticated with check ((select auth.uid())=user_id);
create policy ayn_photo_preferences_update on public.ayn_recipient_photo_preferences for update to authenticated using ((select auth.uid())=user_id) with check ((select auth.uid())=user_id);
-- Bounded per-account counter, no accumulating lookup history.
create function public.ayn_consume_recipient_photo_lookup(p_user_id uuid) returns boolean
language sql volatile security invoker set search_path='' as $$
  insert into public.ayn_recipient_photo_preferences as p(user_id,lookup_window,lookup_count)
  values(p_user_id,now(),1)
  on conflict(user_id) do update
  set lookup_window=case when p.lookup_window <= now()-interval '1 minute' then now() else p.lookup_window end,
      lookup_count=case when p.lookup_window <= now()-interval '1 minute' then 1 else least(p.lookup_count+1,31) end
  returning lookup_count<=30
$$;
revoke execute on function public.ayn_consume_recipient_photo_lookup(uuid) from public,anon,authenticated;
grant execute on function public.ayn_consume_recipient_photo_lookup(uuid) to service_role;
