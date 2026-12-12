-- Wallet ownership proof (SEP-53 signed challenge). NOT APPLIED automatically: review and apply manually.
-- Depends on 20261210013000_aynqora_core.sql.

-- 1. Server-only challenge store. RLS on and no grants/policies for anon or authenticated:
--    only service_role (used by /api/wallet-challenge and /api/verify-wallet) can read or write it.
create table if not exists public.ayn_wallet_challenges (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  public_key text not null check (public_key ~ '^G[A-Z2-7]{55}$'),
  nonce_hash text not null unique check (nonce_hash ~ '^[a-f0-9]{64}$'),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  used_at timestamptz,
  constraint ayn_challenge_window check (expires_at > created_at and expires_at <= created_at + interval '10 minutes'),
  constraint ayn_challenge_used_order check (used_at is null or used_at >= created_at)
);
create index if not exists ayn_challenge_user_time on public.ayn_wallet_challenges(user_id, created_at desc);
create index if not exists ayn_challenge_expiry on public.ayn_wallet_challenges(expires_at);

alter table public.ayn_wallet_challenges enable row level security;
revoke all on public.ayn_wallet_challenges from public, anon, authenticated;
grant select, insert, update, delete on public.ayn_wallet_challenges to service_role;

-- Race-free rate limit: max 5 challenges per user per 5 minutes. The per-user advisory lock serializes
-- concurrent inserts; created_at is forced to now() so the caller cannot backdate rows to dodge the window.
-- /api/wallet-challenge maps the 'ayn_challenge_rate_limited' error to HTTP 429.
create or replace function public.ayn_challenge_rate_limit() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('ayn_wallet_challenges:' || new.user_id::text));
  new.created_at := pg_catalog.now();
  if (select count(*) from public.ayn_wallet_challenges c
      where c.user_id = new.user_id and c.created_at > pg_catalog.now() - interval '5 minutes') >= 5 then
    raise exception 'ayn_challenge_rate_limited' using errcode = 'P0001';
  end if;
  return new;
end;
$$;
revoke all on function public.ayn_challenge_rate_limit() from public, anon, authenticated;

drop trigger if exists ayn_challenge_rate_limit on public.ayn_wallet_challenges;
create trigger ayn_challenge_rate_limit before insert on public.ayn_wallet_challenges
  for each row execute function public.ayn_challenge_rate_limit();

-- 2. Verified flag, writable only by the server.
alter table public.ayn_wallets add column if not exists verified_at timestamptz;

-- An address can be verified by ONE account only. A second account trying to verify an already
-- claimed address gets 409 'Esta direccion ya esta verificada en otra cuenta.' (pre-checked in
-- /api/wallet-challenge; this index closes the race in /api/verify-wallet, where PostgREST returns 409).
-- Unlinking (deleting the row) releases the claim.
create unique index if not exists ayn_wallets_verified_public_key
  on public.ayn_wallets(public_key) where verified_at is not null;

-- Replace the table-level INSERT grant with a column-level grant that omits verified_at (and created_at),
-- so a client cannot self-certify. UPDATE stays limited to (label) from the core migration.
revoke insert on public.ayn_wallets from authenticated;
grant insert (user_id, public_key, label, kind, network) on public.ayn_wallets to authenticated;
revoke update on public.ayn_wallets from authenticated;
grant update (label) on public.ayn_wallets to authenticated;

drop policy if exists ayn_wallet_insert on public.ayn_wallets;
create policy ayn_wallet_insert on public.ayn_wallets for insert to authenticated
  with check ((select auth.uid()) = user_id and kind = 'watch_only' and network = 'testnet' and verified_at is null);

-- 3. At most 3 wallets per user. The per-user advisory lock serializes concurrent inserts so the
--    count cannot be raced past the limit. Applies to every role, including service_role.
create or replace function public.ayn_wallet_limit() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('ayn_wallets:' || new.user_id::text));
  if (select count(*) from public.ayn_wallets w where w.user_id = new.user_id) >= 3 then
    raise exception 'wallet_limit_reached: maximo 3 billeteras por usuario' using errcode = 'check_violation';
  end if;
  return new;
end;
$$;
revoke all on function public.ayn_wallet_limit() from public, anon, authenticated;

drop trigger if exists ayn_wallet_limit on public.ayn_wallets;
create trigger ayn_wallet_limit before insert on public.ayn_wallets
  for each row execute function public.ayn_wallet_limit();

-- 4. Authenticated payment requests must target a wallet the user has verified.
drop policy if exists ayn_request_insert on public.ayn_payment_requests;
create policy ayn_request_insert on public.ayn_payment_requests for insert to authenticated
  with check (
    (select auth.uid()) = user_id and status = 'pending' and transaction_hash is null
    and confirmed_at is null and network = 'testnet'
    and exists (
      select 1 from public.ayn_wallets w
      where w.user_id = (select auth.uid()) and w.public_key = wallet_address
        and w.network = 'testnet' and w.verified_at is not null
    )
  );
