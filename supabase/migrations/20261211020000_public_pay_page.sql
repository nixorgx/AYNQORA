-- Public payment page (#/pay/<uuid>). NOT APPLIED automatically: review and apply manually.
-- Depends on 20261210013000_aynqora_core.sql and 20261211010000_wallet_ownership.sql (ayn_wallets.verified_at).
--
-- The payment tables stay private (RLS on, no grants for anon). A single SECURITY DEFINER function exposes the
-- minimum fields a payer needs to see, for ONE request identified by its id.
--
-- Enumeration risk: the function only answers an exact id lookup and returns zero rows when the request does not
-- exist; there is no list/search entry point. Request ids are gen_random_uuid() (UUID v4, 122 random bits), which
-- are not guessable, so possession of the link is the capability to see the request. Anyone who has the link can
-- read what is returned below, so nothing private is included: no user_id, no email, no transaction_hash and no
-- confirmed_at, no wallet label, no business description.
--
-- Fields returned: business_name (null when the owner has not set one), amount as exact decimal text,
-- asset_code, asset_issuer, memo, concept, status, expires_at, wallet_address, network and wallet_verified
-- (true only when the destination address is verified for the request owner in ayn_wallets).
-- Expiry is NOT folded into status: the client compares expires_at with the clock and shows "expired" itself.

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
    ) as wallet_verified
  from public.ayn_payment_requests r
  left join public.ayn_businesses b on b.user_id = r.user_id
  where r.id = p_id;
$$;

revoke all on function public.ayn_public_request(uuid) from public;
grant execute on function public.ayn_public_request(uuid) to anon, authenticated;
