-- Business wallet SEP-53 verification. Apply BEFORE deploying API/frontend updates.
-- Business stays separate from ayn_wallets personal records and can never modify its locked wallet address.
alter table public.ayn_businesses add column if not exists verified_at timestamptz;
-- Only the privileged verification RPC may set verified_at.
-- Revoke table-level INSERT/UPDATE, then grant only legitimate client columns.
revoke insert, update on public.ayn_businesses from public, anon, authenticated;
revoke insert (verified_at), update (verified_at) on public.ayn_businesses from public, anon, authenticated;
grant insert (id, user_id, business_name, description, created_at, category, wallet_address)
  on public.ayn_businesses to authenticated;
grant update (business_name, description, category, wallet_address)
  on public.ayn_businesses to authenticated;
-- Fail the migration if any inherited privileges allow self-verification.
do $guard$
begin
  if has_column_privilege('authenticated','public.ayn_businesses','verified_at','INSERT')
     or has_column_privilege('authenticated','public.ayn_businesses','verified_at','UPDATE')
     or has_column_privilege('anon','public.ayn_businesses','verified_at','INSERT')
     or has_column_privilege('anon','public.ayn_businesses','verified_at','UPDATE') then
    raise exception 'Business verification column must be server-only';
  end if;
end;
$guard$;
create unique index if not exists ayn_business_verified_address_unique
  on public.ayn_businesses(wallet_address) where verified_at is not null;

-- SERIALIZED per-address claim across the personal and business tables. Server-only, called after
-- SEP-53 verification; checks real row association, distinct ownership and cross-table claim.
create or replace function public.ayn_record_wallet_ownership(p_user_id uuid, p_address text)
returns text language plpgsql security invoker set search_path = '' as $$
declare
  has_personal boolean;
  has_business boolean;
begin
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('ayn_verified:' || p_address));
  select exists(select 1 from public.ayn_wallets w
    where w.user_id = p_user_id and w.public_key = p_address and w.network = 'testnet')
    into has_personal;
  select exists(select 1 from public.ayn_businesses b
    where b.user_id = p_user_id and b.wallet_address = p_address)
    into has_business;
  if has_personal = has_business then
    return 'not_linked';
  end if;
  if exists(select 1 from public.ayn_wallets w where w.public_key = p_address
      and w.user_id <> p_user_id and w.verified_at is not null)
     or exists(select 1 from public.ayn_businesses b where b.wallet_address = p_address
      and b.user_id <> p_user_id and b.verified_at is not null) then
    return 'claimed';
  end if;
  if has_business then
    update public.ayn_businesses b set verified_at = coalesce(b.verified_at, pg_catalog.now())
      where b.user_id = p_user_id and b.wallet_address = p_address;
    return 'business';
  end if;
  update public.ayn_wallets w set verified_at = coalesce(w.verified_at, pg_catalog.now())
    where w.user_id = p_user_id and w.public_key = p_address and w.network = 'testnet';
  return 'personal';
end;
$$;
revoke all on function public.ayn_record_wallet_ownership(uuid,text) from public,anon,authenticated;
grant execute on function public.ayn_record_wallet_ownership(uuid,text) to service_role;

-- Business payment requests have independent verified ownership. Keep the original personal checks.
drop policy if exists ayn_request_insert on public.ayn_payment_requests;
create policy ayn_request_insert on public.ayn_payment_requests for insert to authenticated
with check (
  (select auth.uid()) = user_id and status = 'pending' and transaction_hash is null
  and confirmed_at is null and network = 'testnet'
  and (
    (workspace = 'personal' and exists (
      select 1 from public.ayn_wallets w
      where w.user_id = (select auth.uid()) and w.public_key = wallet_address
        and w.network = 'testnet' and w.verified_at is not null
    ))
    or (workspace = 'business' and exists (
      select 1 from public.ayn_businesses b
      where b.user_id = (select auth.uid()) and b.wallet_address = ayn_payment_requests.wallet_address
        and b.verified_at is not null
    ))
  )
);

-- Escrow draft insertion accepts the merchant's verified business address (not the personal address).
drop policy if exists ayn_escrow_insert on public.ayn_escrow_requests;
create policy ayn_escrow_insert on public.ayn_escrow_requests for insert to authenticated
  with check (
    (select auth.uid()) = user_id and status = 'draft' and network = 'testnet'
    and asset_code = 'USDC' and asset_issuer = public.ayn_escrow_usdc_issuer()
    and contract_id is null and payer_address is null and payer_user_id is null
    and platform_address is null and admin_address is null and resolver_address is null
    and (exists (
      select 1 from public.ayn_wallets w
      where w.user_id = (select auth.uid()) and w.public_key = merchant_address
        and w.network = 'testnet' and w.verified_at is not null
    ) or exists (
      select 1 from public.ayn_businesses b
      where b.user_id = (select auth.uid()) and b.wallet_address = merchant_address
        and b.verified_at is not null
    ))
  );

-- Keep public payment pages' verified indicator truthful for either independently verified wallet.
create or replace function public.ayn_public_request(p_id uuid)
returns table (
  business_name text,
  amount text,
  asset_code text,
  asset_issuer text,
  memo text,
  concept text,
  status text,
  expires_at timestamptz,
  wallet_address text,
  network text,
  wallet_verified boolean
)
language sql
stable
security definer
set search_path = ''
as $$
  select
    b.business_name,
    r.amount::text,
    r.asset_code,
    r.asset_issuer,
    r.memo,
    r.concept,
    r.status,
    r.expires_at,
    r.wallet_address,
    r.network,
    exists (
      select 1
      from public.ayn_wallets w
      where w.user_id = r.user_id
        and w.public_key = r.wallet_address
        and w.network = r.network
        and w.verified_at is not null
    ) or exists (
      select 1 from public.ayn_businesses b
      where b.user_id = r.user_id and b.wallet_address = r.wallet_address
        and b.verified_at is not null
    ) as wallet_verified
  from public.ayn_payment_requests r
  left join public.ayn_businesses b on b.user_id = r.user_id
  where r.id = p_id;
$$;

create or replace function public.ayn_public_escrow(p_id uuid)
returns table (
  business_name text, amount text, asset_code text, asset_issuer text, concept text, status text,
  expires_at timestamptz, merchant_address text, wallet_verified boolean, contract_id text,
  payer_address text, network text, expected_payer_address text
)
language sql stable security definer set search_path = '' as $$
  select
    b.business_name, r.amount::text, r.asset_code, r.asset_issuer, r.concept, r.status, r.expires_at,
    r.merchant_address,
    exists (
      select 1 from public.ayn_wallets w
      where w.user_id = r.user_id and w.public_key = r.merchant_address
        and w.network = r.network and w.verified_at is not null
    ) or exists (
      select 1 from public.ayn_businesses b
      where b.user_id = r.user_id and b.wallet_address = r.merchant_address
        and b.verified_at is not null
    ) as wallet_verified,
    r.contract_id, r.payer_address, r.network, r.expected_payer_address
  from public.ayn_escrow_requests r
  left join public.ayn_businesses b on b.user_id = r.user_id
  where r.id = p_id;
$$;

-- No service_role credentials or private keys belong in the browser.
