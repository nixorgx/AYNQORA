-- Preserve all existing requests as personal; business requests are explicitly scoped.
alter table public.ayn_payment_requests add column workspace text not null default 'personal'
  constraint ayn_request_workspace_check check (workspace in ('personal','business'));
create index ayn_requests_user_workspace_created_idx on public.ayn_payment_requests(user_id,workspace,created_at desc);
alter table public.ayn_businesses add column category text not null default ''
  constraint ayn_business_category_check check (category in ('','retail','food','services','online','other'));
alter table public.ayn_businesses add column wallet_address text
  constraint ayn_business_wallet_check check (wallet_address is null or wallet_address ~ '^G[A-Z2-7]{55}$');
alter table public.ayn_businesses add constraint ayn_business_config_check check (wallet_address is null or category <> '');
grant update(category,wallet_address) on public.ayn_businesses to authenticated;
-- Business setup may only use a wallet distinct from the owner's personal wallets,
-- permanent card and previous personal invoices. Existing incomplete profiles remain editable.
create policy ayn_business_distinct_insert on public.ayn_businesses as restrictive for insert to authenticated
with check (wallet_address is null or (
  not exists (select 1 from public.ayn_wallets w where w.user_id=ayn_businesses.user_id and w.public_key=ayn_businesses.wallet_address)
  and not exists (select 1 from public.ayn_virtual_cards c where c.user_id=ayn_businesses.user_id and c.wallet_address=ayn_businesses.wallet_address)
  and not exists (select 1 from public.ayn_payment_requests r where r.user_id=ayn_businesses.user_id and r.workspace='personal' and r.wallet_address=ayn_businesses.wallet_address)
));
create policy ayn_business_distinct_update on public.ayn_businesses as restrictive for update to authenticated
using (true) with check (wallet_address is null or (
  not exists (select 1 from public.ayn_wallets w where w.user_id=ayn_businesses.user_id and w.public_key=ayn_businesses.wallet_address)
  and not exists (select 1 from public.ayn_virtual_cards c where c.user_id=ayn_businesses.user_id and c.wallet_address=ayn_businesses.wallet_address)
  and not exists (select 1 from public.ayn_payment_requests r where r.user_id=ayn_businesses.user_id and r.workspace='personal' and r.wallet_address=ayn_businesses.wallet_address)
));
create policy ayn_wallet_exclude_business on public.ayn_wallets as restrictive for insert to authenticated
with check (not exists (select 1 from public.ayn_businesses b where b.user_id=ayn_wallets.user_id and b.wallet_address=ayn_wallets.public_key));
create policy ayn_request_workspace_boundary on public.ayn_payment_requests as restrictive for insert to authenticated
with check (
  (workspace='business' and exists (select 1 from public.ayn_businesses b where b.user_id=ayn_payment_requests.user_id and b.wallet_address=ayn_payment_requests.wallet_address and b.category<>''))
  or (workspace='personal' and not exists (select 1 from public.ayn_businesses b where b.user_id=ayn_payment_requests.user_id and b.wallet_address=ayn_payment_requests.wallet_address))
);
-- Preserve the address identity after setup, including receipts already issued.
create function public.ayn_lock_business_address() returns trigger language plpgsql security invoker set search_path='' as $$
begin
  if old.wallet_address is not null and new.wallet_address is distinct from old.wallet_address then
    raise exception 'Business wallet cannot be changed after setup' using errcode='23514';
  end if;
  return new;
end;
$$;
revoke execute on function public.ayn_lock_business_address() from public,anon,authenticated;
create trigger ayn_lock_business_address before update on public.ayn_businesses for each row execute function public.ayn_lock_business_address();
create policy ayn_preserve_configured_business on public.ayn_businesses as restrictive for delete to authenticated using (wallet_address is null);
