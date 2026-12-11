-- Behavioral checks of 20261211040000_payment_request_limits.sql on a THROWAWAY local database (see local_stubs.sql).
-- Run after escrow_checks.sql, or alone after the migrations (it creates its own users).
\set ON_ERROR_STOP 1
insert into auth.users values ('44444444-4444-4444-8444-444444444444'), ('55555555-5555-4555-8555-555555555555');
insert into public.ayn_wallets(user_id, public_key, verified_at)
  values ('44444444-4444-4444-8444-444444444444', 'GREQUEST' || repeat('A', 48), now()),
         ('55555555-5555-4555-8555-555555555555', 'GOTHERUS' || repeat('B', 48), now());

set role authenticated;
select set_config('request.jwt.claim.sub', '44444444-4444-4444-8444-444444444444', false);
do $$
declare v_n int;
begin
  -- a short-lived POS request (explicit expires_at) is accepted; a backdated created_at is overwritten
  insert into public.ayn_payment_requests(user_id, wallet_address, amount, memo, expires_at, created_at)
    values ('44444444-4444-4444-8444-444444444444', 'GREQUEST' || repeat('A', 48), 1, 'AQ' || repeat('0', 10), now() + interval '30 minutes', now() - interval '3 days');
  select count(*) into v_n from public.ayn_payment_requests where created_at > now() - interval '1 minute';
  if v_n <> 1 then raise exception 'FAIL: created_at was not forced to now()'; end if;
  raise notice 'ok: short expiry accepted, created_at forced';
  -- up to 30 inserts in 10 minutes (one already inserted)
  for i in 1..29 loop
    insert into public.ayn_payment_requests(user_id, wallet_address, amount, memo)
      values ('44444444-4444-4444-8444-444444444444', 'GREQUEST' || repeat('A', 48), 1, 'AQ' || lpad(i::text, 10, '0'));
  end loop;
  begin
    insert into public.ayn_payment_requests(user_id, wallet_address, amount, memo)
      values ('44444444-4444-4444-8444-444444444444', 'GREQUEST' || repeat('A', 48), 1, 'AQ' || repeat('9', 10));
    raise exception 'FAIL: 31st insert in 10 minutes allowed';
  exception when sqlstate 'P0001' then
    if sqlerrm not like 'ayn_request_rate_limited%' then raise; end if;
    raise notice 'ok: rate limit (30 per 10 min)';
  end;
end $$;
reset role;

-- another user is not affected by the first user's limit
set role authenticated;
select set_config('request.jwt.claim.sub', '55555555-5555-4555-8555-555555555555', false);
insert into public.ayn_payment_requests(user_id, wallet_address, amount, memo)
  values ('55555555-5555-4555-8555-555555555555', 'GOTHERUS' || repeat('B', 48), 1, 'AQ' || repeat('2', 10));
reset role;
do $$ begin raise notice 'ok: limits are per user'; end $$;

-- pending limit: 200 open requests. Seed as the table owner with the trigger off (it would otherwise rate-limit the
-- seeding itself), with rows old enough to fall outside the 10-minute window.
alter table public.ayn_payment_requests disable trigger ayn_payment_request_limits;
insert into public.ayn_payment_requests(user_id, wallet_address, amount, memo, created_at, expires_at, status)
  select '55555555-5555-4555-8555-555555555555', 'GOTHERUS' || repeat('B', 48), 1, 'AQ' || lpad(g::text, 10, '0'),
         now() - interval '1 hour', now() + interval '1 day', 'pending'
  from generate_series(1, 198) g;
alter table public.ayn_payment_requests enable trigger ayn_payment_request_limits;
set role authenticated;
select set_config('request.jwt.claim.sub', '55555555-5555-4555-8555-555555555555', false);
do $$ begin
  -- 199 pending now (1 + 198); one more is the 200th and is allowed
  insert into public.ayn_payment_requests(user_id, wallet_address, amount, memo)
    values ('55555555-5555-4555-8555-555555555555', 'GOTHERUS' || repeat('B', 48), 1, 'AQ' || repeat('4', 10));
  begin
    insert into public.ayn_payment_requests(user_id, wallet_address, amount, memo)
      values ('55555555-5555-4555-8555-555555555555', 'GOTHERUS' || repeat('B', 48), 1, 'AQ' || repeat('5', 10));
    raise exception 'FAIL: 201st pending allowed';
  exception when sqlstate 'P0001' then
    if sqlerrm not like 'ayn_request_pending_limit%' then raise; end if;
    raise notice 'ok: pending limit (200)';
  end;
end $$;
reset role;
