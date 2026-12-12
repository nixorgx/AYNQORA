-- "Cobro con garantia" (Trustless Work escrow, single-release v2, Testnet USDC only, platform fee 0 %).
-- NOT APPLIED automatically: review and apply manually (see docs/SECURITY.md, "Escrow").
-- Depends on 20261210013000_aynqora_core.sql, 20261211010000_wallet_ownership.sql (ayn_wallets.verified_at)
-- and 20261211020000_public_pay_page.sql (same public-RPC pattern).
--
-- Trust model: clients may only INSERT a draft (merchant, verified wallet) and CANCEL a draft through a guarded RPC.
-- Every other status change is written by the Vercel Functions with the service role through
-- ayn_escrow_apply_sync, which re-checks the state machine atomically. Intents and events are service_role only.

-- 0. Configured Testnet USDC issuer (Circle). Same value as src/utils.js USDC_TESTNET_ISSUER.
--    If Testnet is reset and the issuer changes, replace this function (and USDC_ISSUER in Vercel/build).
create or replace function public.ayn_escrow_usdc_issuer() returns text
language sql immutable set search_path = '' as $$ select 'GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5'::text $$;
revoke all on function public.ayn_escrow_usdc_issuer() from public;
grant execute on function public.ayn_escrow_usdc_issuer() to anon, authenticated, service_role;

-- State machine, mirrored by TRANSITIONS in api/_lib/escrow-rules.js (a test checks they agree).
create or replace function public.ayn_escrow_transition_allowed(p_from text, p_to text) returns boolean
language sql immutable set search_path = '' as $$
  select case
    when p_from = p_to then p_from in ('draft','awaiting_funding','funded','delivered','released','disputed','resolved','cancelled','tampered')
    when p_from = 'draft' then p_to in ('awaiting_funding','cancelled')
    when p_from = 'awaiting_funding' then p_to in ('funded','delivered','released','disputed','resolved','tampered')
    when p_from = 'funded' then p_to in ('delivered','released','disputed','resolved','tampered')
    when p_from = 'delivered' then p_to in ('released','disputed','resolved','tampered')
    when p_from = 'disputed' then p_to in ('resolved','tampered')
    else false
  end
$$;
revoke all on function public.ayn_escrow_transition_allowed(text,text) from public, anon, authenticated;
grant execute on function public.ayn_escrow_transition_allowed(text,text) to service_role;

-- 1. Escrow requests. id is also the Trustless Work engagementId.
create table if not exists public.ayn_escrow_requests (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete restrict,
  merchant_address text not null check (merchant_address ~ '^G[A-Z2-7]{55}$'),
  amount numeric(20,7) not null check (amount > 0 and amount <= 1000000),
  asset_code text not null default 'USDC' check (asset_code = 'USDC'),
  asset_issuer text not null check (asset_issuer = public.ayn_escrow_usdc_issuer()),
  concept text not null default '' check (char_length(concept) <= 90),
  platform_fee_pct numeric(5,2) not null default 0 check (platform_fee_pct = 0),
  status text not null default 'draft' check (status in
    ('draft','awaiting_funding','funded','delivered','released','disputed','resolved','cancelled','tampered')),
  network text not null default 'testnet' check (network = 'testnet'),
  -- Optional payer fixed by the merchant in the draft: only that address may deploy, and only it is ever linked.
  expected_payer_address text check (expected_payer_address is null or expected_payer_address ~ '^G[A-Z2-7]{55}$'),
  payer_address text check (payer_address is null or payer_address ~ '^G[A-Z2-7]{55}$'),
  payer_user_id uuid references auth.users(id) on delete set null,
  -- AYNQORA roles used when the contract was linked; later validations compare the chain with THESE values.
  platform_address text check (platform_address is null or platform_address ~ '^G[A-Z2-7]{55}$'),
  admin_address text check (admin_address is null or admin_address ~ '^G[A-Z2-7]{55}$'),
  resolver_address text check (resolver_address is null or resolver_address ~ '^G[A-Z2-7]{55}$'),
  contract_id text unique check (contract_id is null or contract_id ~ '^C[A-Z2-7]{55}$'),
  funded_amount numeric(20,7) check (funded_amount is null or funded_amount >= 0),
  dispute_reason text check (dispute_reason is null or char_length(dispute_reason) <= 500),
  onchain_snapshot jsonb check (onchain_snapshot is null or pg_column_size(onchain_snapshot) <= 4096),
  last_synced_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '7 days'),
  constraint ayn_escrow_expiry_window check (expires_at > created_at and expires_at <= created_at + interval '30 days'),
  constraint ayn_escrow_payer_not_merchant check (payer_address is null or payer_address <> merchant_address),
  constraint ayn_escrow_expected_payer_not_merchant check (expected_payer_address is null or expected_payer_address <> merchant_address),
  constraint ayn_escrow_payer_is_expected check (
    expected_payer_address is null or payer_address is null or payer_address = expected_payer_address),
  constraint ayn_escrow_linked_after_draft check (
    status in ('draft','cancelled')
    or (contract_id is not null and payer_address is not null
        and platform_address is not null and admin_address is not null and resolver_address is not null)
    or status = 'tampered'
  ),
  constraint ayn_escrow_draft_unlinked check (status <> 'draft' or (contract_id is null and payer_address is null and payer_user_id is null))
);
create index if not exists ayn_escrow_user_date on public.ayn_escrow_requests(user_id, created_at desc);
create index if not exists ayn_escrow_payer_user on public.ayn_escrow_requests(payer_user_id) where payer_user_id is not null;
create index if not exists ayn_escrow_open_status on public.ayn_escrow_requests(status)
  where status in ('awaiting_funding','funded','delivered','disputed');

-- 2. Intents: unsigned XDRs built by the server, pending signature (single use, 10 minutes). service_role only.
create table if not exists public.ayn_escrow_intents (
  id uuid primary key default gen_random_uuid(),
  escrow_id uuid not null references public.ayn_escrow_requests(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  action text not null check (action in ('deploy','fund','deliver','approve_release','dispute')),
  signer text not null check (signer ~ '^G[A-Z2-7]{55}$'),
  tx_hash text not null unique check (tx_hash ~ '^[a-f0-9]{64}$'),
  tx_body_len integer not null check (tx_body_len between 44 and 60000),
  predicted_contract_id text check (predicted_contract_id is null or predicted_contract_id ~ '^C[A-Z2-7]{55}$'),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  submitted_at timestamptz,
  constraint ayn_escrow_intent_window check (expires_at > created_at and expires_at <= created_at + interval '15 minutes'),
  constraint ayn_escrow_intent_deploy_contract check ((action = 'deploy') = (predicted_contract_id is not null)),
  constraint ayn_escrow_intent_submit_order check (submitted_at is null or submitted_at >= created_at)
);
create index if not exists ayn_escrow_intent_escrow on public.ayn_escrow_intents(escrow_id, action, submitted_at desc);
create index if not exists ayn_escrow_intent_user_time on public.ayn_escrow_intents(user_id, created_at desc);
create index if not exists ayn_escrow_intent_expiry on public.ayn_escrow_intents(expires_at);

-- 3. Events: submitted transactions and applied transitions (audit). service_role only.
create table if not exists public.ayn_escrow_events (
  id bigint generated by default as identity primary key,
  escrow_id uuid not null references public.ayn_escrow_requests(id) on delete cascade,
  action text not null check (action in ('deploy','fund','deliver','approve_release','dispute','sync','operator')),
  actor_address text check (actor_address is null or actor_address ~ '^G[A-Z2-7]{55}$'),
  tx_hash text unique check (tx_hash is null or tx_hash ~ '^[a-f0-9]{64}$'),
  ledger bigint check (ledger is null or ledger >= 0),
  confirmed boolean not null default false,
  from_status text,
  to_status text,
  note text check (note is null or char_length(note) <= 500),
  created_at timestamptz not null default now()
);
create index if not exists ayn_escrow_event_escrow on public.ayn_escrow_events(escrow_id, created_at desc);

-- 3b. Generic per-user rate limit buckets for server calls (e.g. /api/escrow-sync). service_role only.
create table if not exists public.ayn_escrow_rate_events (
  id bigint generated by default as identity primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  kind text not null check (kind in ('sync')),
  created_at timestamptz not null default now()
);
create index if not exists ayn_escrow_rate_user_kind on public.ayn_escrow_rate_events(user_id, kind, created_at desc);

-- 4. Privileges. RLS on everywhere; clients never get UPDATE/DELETE on escrow rows.
alter table public.ayn_escrow_requests enable row level security;
alter table public.ayn_escrow_intents enable row level security;
alter table public.ayn_escrow_events enable row level security;
alter table public.ayn_escrow_rate_events enable row level security;
revoke all on public.ayn_escrow_requests, public.ayn_escrow_intents, public.ayn_escrow_events, public.ayn_escrow_rate_events
  from public, anon, authenticated;
grant select on public.ayn_escrow_requests to authenticated;
-- id is NOT grantable: it always comes from gen_random_uuid() (the engagementId is never chosen by a client).
grant insert (user_id, merchant_address, amount, asset_code, asset_issuer, concept, network, expected_payer_address)
  on public.ayn_escrow_requests to authenticated;
grant select, insert, update, delete on public.ayn_escrow_requests, public.ayn_escrow_intents, public.ayn_escrow_events,
  public.ayn_escrow_rate_events to service_role;
grant usage, select on sequence public.ayn_escrow_events_id_seq, public.ayn_escrow_rate_events_id_seq to service_role;
-- Explicit (Supabase grants these by default, but the escrow functions must not depend on it).
grant select on public.ayn_wallets to service_role;
grant insert on public.ayn_notifications to service_role;

drop policy if exists ayn_escrow_read on public.ayn_escrow_requests;
create policy ayn_escrow_read on public.ayn_escrow_requests for select to authenticated
  using ((select auth.uid()) = user_id);

-- Merchant creates a draft for one of its VERIFIED wallets. Status/contract/payer columns are not grantable,
-- so they always take their defaults (draft, null).
drop policy if exists ayn_escrow_insert on public.ayn_escrow_requests;
create policy ayn_escrow_insert on public.ayn_escrow_requests for insert to authenticated
  with check (
    (select auth.uid()) = user_id and status = 'draft' and network = 'testnet'
    and asset_code = 'USDC' and asset_issuer = public.ayn_escrow_usdc_issuer()
    and contract_id is null and payer_address is null and payer_user_id is null
    and platform_address is null and admin_address is null and resolver_address is null
    and exists (
      select 1 from public.ayn_wallets w
      where w.user_id = (select auth.uid()) and w.public_key = merchant_address
        and w.network = 'testnet' and w.verified_at is not null
    )
  );

-- 5. Max 20 open drafts per merchant (advisory lock per user: race-free). created_at forced to now().
create or replace function public.ayn_escrow_request_guard() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('ayn_escrow_requests:' || new.user_id::text));
  new.created_at := pg_catalog.now();
  new.updated_at := pg_catalog.now();
  if new.expires_at is null or new.expires_at > pg_catalog.now() + interval '30 days' then
    new.expires_at := pg_catalog.now() + interval '7 days';
  end if;
  if (select count(*) from public.ayn_escrow_requests r
      where r.user_id = new.user_id and r.status = 'draft' and r.expires_at > pg_catalog.now()) >= 20 then
    raise exception 'ayn_escrow_rate_limited: demasiados cobros con garantia abiertos' using errcode = 'P0001';
  end if;
  return new;
end;
$$;
revoke all on function public.ayn_escrow_request_guard() from public, anon, authenticated;
drop trigger if exists ayn_escrow_request_guard on public.ayn_escrow_requests;
create trigger ayn_escrow_request_guard before insert on public.ayn_escrow_requests
  for each row execute function public.ayn_escrow_request_guard();

-- 6. Intent guard: locks the escrow row (serializes with cancel/apply_sync), refuses closed escrows and limits
--    intents to 10 per user, 5 per user and escrow, and 20 per escrow every 5 minutes. created_at forced to now().
--    /api/escrow-action maps 'ayn_escrow_rate_limited' to HTTP 429.
create or replace function public.ayn_escrow_intent_guard() returns trigger
language plpgsql security invoker set search_path = '' as $$
declare v_status text;
begin
  select r.status into v_status from public.ayn_escrow_requests r where r.id = new.escrow_id for update;
  if not found or v_status in ('released','resolved','cancelled','tampered') then
    raise exception 'ayn_escrow_closed' using errcode = 'P0001';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('ayn_escrow_intents:' || new.user_id::text));
  new.created_at := pg_catalog.now();
  new.submitted_at := null;
  -- Same limits as INTENT_LIMITS in api/_lib/escrow-store.js (pre-checked there before calling Trustless Work).
  if (select count(*) from public.ayn_escrow_intents i
      where i.user_id = new.user_id and i.created_at > pg_catalog.now() - interval '5 minutes') >= 10
     or (select count(*) from public.ayn_escrow_intents i
      where i.user_id = new.user_id and i.escrow_id = new.escrow_id
        and i.created_at > pg_catalog.now() - interval '5 minutes') >= 5
     or (select count(*) from public.ayn_escrow_intents i
      where i.escrow_id = new.escrow_id and i.created_at > pg_catalog.now() - interval '5 minutes') >= 20 then
    raise exception 'ayn_escrow_rate_limited' using errcode = 'P0001';
  end if;
  return new;
end;
$$;
revoke all on function public.ayn_escrow_intent_guard() from public, anon, authenticated;
drop trigger if exists ayn_escrow_intent_guard on public.ayn_escrow_intents;
create trigger ayn_escrow_intent_guard before insert on public.ayn_escrow_intents
  for each row execute function public.ayn_escrow_intent_guard();

-- 6b. Per-user rate limit for server calls (atomic: advisory lock per user+kind). service_role only.
create or replace function public.ayn_escrow_take_rate(p_user_id uuid, p_kind text, p_limit integer, p_window_seconds integer)
returns boolean language plpgsql security invoker set search_path = '' as $$
begin
  if p_limit < 1 or p_limit > 1000 or p_window_seconds < 1 or p_window_seconds > 3600 then return false; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('ayn_escrow_rate:' || p_user_id::text || ':' || p_kind));
  if (select count(*) from public.ayn_escrow_rate_events e
      where e.user_id = p_user_id and e.kind = p_kind
        and e.created_at > pg_catalog.now() - pg_catalog.make_interval(secs => p_window_seconds)) >= p_limit then
    return false;
  end if;
  insert into public.ayn_escrow_rate_events(user_id, kind) values (p_user_id, p_kind);
  return true;
end;
$$;
revoke all on function public.ayn_escrow_take_rate(uuid,text,integer,integer) from public, anon, authenticated;
grant execute on function public.ayn_escrow_take_rate(uuid,text,integer,integer) to service_role;

-- 6c. A merchant cannot unlink a wallet that backs an open escrow (its verification would silently disappear).
create or replace function public.ayn_wallet_escrow_guard() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  if exists (select 1 from public.ayn_escrow_requests r
             where r.user_id = old.user_id and r.merchant_address = old.public_key
               and r.status in ('draft','awaiting_funding','funded','delivered','disputed','tampered')) then
    raise exception 'ayn_wallet_has_open_escrow: la billetera respalda un cobro con garantia abierto' using errcode = 'P0001';
  end if;
  return old;
end;
$$;
revoke all on function public.ayn_wallet_escrow_guard() from public, anon, authenticated;
drop trigger if exists ayn_wallet_escrow_guard on public.ayn_wallets;
create trigger ayn_wallet_escrow_guard before delete on public.ayn_wallets
  for each row execute function public.ayn_wallet_escrow_guard();

-- 7. Notifications for escrow transitions.
alter table public.ayn_notifications drop constraint if exists ayn_notifications_kind_check;
alter table public.ayn_notifications add constraint ayn_notifications_kind_check check (kind in (
  'payment_confirmed','system','escrow_funded','escrow_delivered','escrow_released','escrow_disputed','escrow_resolved','escrow_tampered'));

-- 8. Atomic transition, executable ONLY by service_role (security invoker: runs with the caller's rights).
--    Applies only if the row is still in p_expected_status and the transition is allowed; linking a contract
--    (contract, payer and the AYNQORA roles used) is only possible from draft and only once. Returns true when applied.
create or replace function public.ayn_escrow_notify(p_row public.ayn_escrow_requests, p_status text)
returns void language plpgsql security invoker set search_path = '' as $$
declare v_title text;
begin
  v_title := case p_status
    when 'funded' then 'Cobro con garantia fondeado'
    when 'delivered' then 'Entrega registrada en el cobro con garantia'
    when 'released' then 'Fondos liberados del cobro con garantia'
    when 'disputed' then 'Cobro con garantia en disputa'
    when 'resolved' then 'Disputa resuelta en el cobro con garantia'
    when 'tampered' then 'Cobro con garantia bloqueado: revision necesaria'
    else null end;
  if v_title is null then return; end if;
  insert into public.ayn_notifications(user_id, kind, title, body)
    values (p_row.user_id, 'escrow_' || p_status, v_title, 'Estado verificado en Stellar Testnet por el servidor.');
  -- Both parties are told about tampering, disputes and resolutions.
  if p_row.payer_user_id is not null and p_row.payer_user_id <> p_row.user_id
     and p_status in ('tampered','disputed','resolved','released') then
    insert into public.ayn_notifications(user_id, kind, title, body)
      values (p_row.payer_user_id, 'escrow_' || p_status, v_title, 'Estado verificado en Stellar Testnet por el servidor.');
  end if;
end;
$$;
revoke all on function public.ayn_escrow_notify(public.ayn_escrow_requests, text) from public, anon, authenticated;
grant execute on function public.ayn_escrow_notify(public.ayn_escrow_requests, text) to service_role;

create or replace function public.ayn_escrow_apply_sync(
  p_id uuid, p_expected_status text, p_new_status text, p_contract_id text, p_payer_address text,
  p_payer_user_id uuid, p_snapshot jsonb, p_dispute_reason text, p_funded_amount text,
  p_platform_address text, p_admin_address text, p_resolver_address text
) returns boolean language plpgsql security invoker set search_path = '' as $$
declare
  r public.ayn_escrow_requests;
  v_linking boolean;
begin
  if not public.ayn_escrow_transition_allowed(p_expected_status, p_new_status) then return false; end if;
  select * into r from public.ayn_escrow_requests where id = p_id and status = p_expected_status for update;
  if not found then return false; end if;
  if r.contract_id is not null and p_contract_id is distinct from r.contract_id then return false; end if;
  if r.payer_address is not null and p_payer_address is distinct from r.payer_address then return false; end if;
  v_linking := r.contract_id is null and p_new_status not in ('draft','cancelled','tampered');
  if v_linking and (p_expected_status <> 'draft' or p_contract_id is null or p_payer_address is null
      or p_payer_user_id is null or p_platform_address is null or p_admin_address is null or p_resolver_address is null) then
    return false;
  end if;
  if not v_linking and p_new_status <> 'tampered' and (p_platform_address is not null or p_admin_address is not null
      or p_resolver_address is not null) then
    return false; -- stored roles are immutable once linked
  end if;
  if r.expected_payer_address is not null and p_payer_address is not null and p_payer_address <> r.expected_payer_address then
    return false;
  end if;
  if p_funded_amount is not null and p_funded_amount !~ '^\d{1,10}(\.\d{1,7})?$' then return false; end if;

  update public.ayn_escrow_requests set
    status = p_new_status,
    contract_id = case when v_linking then p_contract_id else r.contract_id end,
    payer_address = case when v_linking then p_payer_address else r.payer_address end,
    payer_user_id = case when v_linking then p_payer_user_id else r.payer_user_id end,
    platform_address = case when v_linking then p_platform_address else r.platform_address end,
    admin_address = case when v_linking then p_admin_address else r.admin_address end,
    resolver_address = case when v_linking then p_resolver_address else r.resolver_address end,
    onchain_snapshot = coalesce(p_snapshot, r.onchain_snapshot),
    dispute_reason = coalesce(left(p_dispute_reason, 500), r.dispute_reason),
    funded_amount = coalesce(p_funded_amount::numeric, r.funded_amount),
    last_synced_at = pg_catalog.now(),
    updated_at = pg_catalog.now()
  where id = p_id
  returning * into r;

  if p_new_status <> p_expected_status then
    insert into public.ayn_escrow_events(escrow_id, action, from_status, to_status, confirmed)
      values (p_id, 'sync', p_expected_status, p_new_status, true);
    perform public.ayn_escrow_notify(r, p_new_status);
  end if;
  return true;
end;
$$;
revoke all on function public.ayn_escrow_apply_sync(uuid,text,text,text,text,uuid,jsonb,text,text,text,text,text) from public, anon, authenticated;
grant execute on function public.ayn_escrow_apply_sync(uuid,text,text,text,text,uuid,jsonb,text,text,text,text,text) to service_role;

-- 8b. Operator-only (service_role, e.g. from the Supabase SQL editor) reversal of a false 'tampered' after a manual
--     review against the chain. Always leaves an 'operator' event with the reason. Never callable by clients.
create or replace function public.ayn_escrow_operator_reset(p_id uuid, p_new_status text, p_note text)
returns boolean language plpgsql security invoker set search_path = '' as $$
declare r public.ayn_escrow_requests;
begin
  if p_new_status not in ('awaiting_funding','funded','delivered','disputed','released','resolved') then return false; end if;
  if p_note is null or char_length(btrim(p_note)) < 10 or char_length(p_note) > 500 then return false; end if;
  select * into r from public.ayn_escrow_requests where id = p_id and status = 'tampered' for update;
  if not found or r.contract_id is null or r.payer_address is null then return false; end if;
  update public.ayn_escrow_requests set status = p_new_status, updated_at = pg_catalog.now(), last_synced_at = null
    where id = p_id returning * into r;
  insert into public.ayn_escrow_events(escrow_id, action, from_status, to_status, confirmed, note)
    values (p_id, 'operator', 'tampered', p_new_status, true, p_note);
  return true;
end;
$$;
revoke all on function public.ayn_escrow_operator_reset(uuid,text,text) from public, anon, authenticated;
grant execute on function public.ayn_escrow_operator_reset(uuid,text,text) to service_role;

-- 9. Merchant cancels a DRAFT. Refused while a deploy intent that could still be linked is live or was submitted
--    (a contract may exist). When the merchant fixed an expected payer, intents from other addresses can never be
--    linked, so they do not block the cancellation.
create or replace function public.ayn_escrow_cancel(p_id uuid) returns boolean
language plpgsql security definer set search_path = '' as $$
declare r public.ayn_escrow_requests;
begin
  select * into r from public.ayn_escrow_requests
    where id = p_id and user_id = (select auth.uid()) for update;
  if not found or r.status <> 'draft' then return false; end if;
  if exists (select 1 from public.ayn_escrow_intents i
             where i.escrow_id = p_id and i.action = 'deploy'
               and (i.submitted_at is not null or i.expires_at > pg_catalog.now())
               and (r.expected_payer_address is null or i.signer = r.expected_payer_address)) then
    return false;
  end if;
  update public.ayn_escrow_requests set status = 'cancelled', updated_at = pg_catalog.now() where id = p_id;
  return true;
end;
$$;
revoke all on function public.ayn_escrow_cancel(uuid) from public, anon;
grant execute on function public.ayn_escrow_cancel(uuid) to authenticated;

-- 10. Public escrow page data (#/escrow/<uuid>), same pattern and enumeration argument as ayn_public_request:
--     exact id lookup only, zero rows when unknown, UUID v4 ids. Never returns user_id, payer_user_id, email,
--     snapshot, dispute reason or business description.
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
    ) as wallet_verified,
    r.contract_id, r.payer_address, r.network, r.expected_payer_address
  from public.ayn_escrow_requests r
  left join public.ayn_businesses b on b.user_id = r.user_id
  where r.id = p_id;
$$;
revoke all on function public.ayn_public_escrow(uuid) from public;
grant execute on function public.ayn_public_escrow(uuid) to anon, authenticated;
