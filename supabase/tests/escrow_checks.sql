-- Behavioral checks of 20261211030000_escrow.sql on a THROWAWAY local database (see local_stubs.sql for usage).
\set ON_ERROR_STOP 1
grant select on public.ayn_notifications to service_role; -- test-only read
insert into auth.users values ('11111111-1111-4111-8111-111111111111'), ('22222222-2222-4222-8222-222222222222');
insert into public.ayn_wallets(user_id, public_key, verified_at)
  values ('11111111-1111-4111-8111-111111111111', 'GMERCHANT' || repeat('A', 47), now());

-- client: merchant inserts a draft (no id), cannot choose id, cannot update
set role authenticated;
select set_config('request.jwt.claim.sub', '11111111-1111-4111-8111-111111111111', false);
insert into public.ayn_escrow_requests(user_id, merchant_address, amount, asset_code, asset_issuer, concept, network, expected_payer_address)
  values ('11111111-1111-4111-8111-111111111111', 'GMERCHANT' || repeat('A', 47), 5, 'USDC', public.ayn_escrow_usdc_issuer(), 'Pedido', 'testnet', 'GPAYER' || repeat('B', 50));
do $$ begin
  begin
    insert into public.ayn_escrow_requests(id, user_id, merchant_address, amount, asset_code, asset_issuer, network)
      values (gen_random_uuid(), '11111111-1111-4111-8111-111111111111', 'GMERCHANT' || repeat('A', 47), 5, 'USDC', public.ayn_escrow_usdc_issuer(), 'testnet');
    raise exception 'FAIL: id insert allowed';
  exception when insufficient_privilege then raise notice 'ok: id not grantable';
  end;
  begin
    update public.ayn_escrow_requests set status = 'funded';
    raise exception 'FAIL: update allowed';
  exception when insufficient_privilege then raise notice 'ok: no client update';
  end;
  begin
    insert into public.ayn_escrow_requests(user_id, merchant_address, amount, asset_code, asset_issuer, network)
      values ('11111111-1111-4111-8111-111111111111', 'GMERCHANT' || repeat('A', 47), 5, 'USDC', 'G' || repeat('C', 55), 'testnet');
    raise exception 'FAIL: foreign issuer allowed';
  exception when check_violation or insufficient_privilege then raise notice 'ok: issuer enforced';
  end;
  begin
    perform public.ayn_escrow_apply_sync(null,null,null,null,null,null,null,null,null,null,null,null);
    raise exception 'FAIL: client can call apply_sync';
  exception when insufficient_privilege then raise notice 'ok: apply_sync service only';
  end;
  begin
    delete from public.ayn_wallets;
    raise exception 'FAIL: wallet with open escrow deleted';
  exception when raise_exception then raise notice 'ok: wallet delete guarded';
  end;
end $$;
reset role;

-- server: intents, linking, transitions, notifications
set role service_role;
do $$
declare v_id uuid; v_ok boolean; v_n int;
begin
  select id into v_id from public.ayn_escrow_requests limit 1;
  -- intent from an unexpected payer, live: cancel must still be allowed later? (test below)
  insert into public.ayn_escrow_intents(escrow_id, user_id, action, signer, tx_hash, tx_body_len, predicted_contract_id, expires_at)
    values (v_id, '22222222-2222-4222-8222-222222222222', 'deploy', 'GOTHER' || repeat('D', 50), repeat('a', 64), 100, 'C' || repeat('E', 55), now() + interval '10 minutes');
  -- per user+escrow limit: 5
  for i in 2..5 loop
    insert into public.ayn_escrow_intents(escrow_id, user_id, action, signer, tx_hash, tx_body_len, expires_at)
      values (v_id, '22222222-2222-4222-8222-222222222222', 'fund', 'GPAYER' || repeat('B', 50), repeat(i::text, 64), 100, now() + interval '10 minutes');
  end loop;
  begin
    insert into public.ayn_escrow_intents(escrow_id, user_id, action, signer, tx_hash, tx_body_len, expires_at)
      values (v_id, '22222222-2222-4222-8222-222222222222', 'fund', 'GPAYER' || repeat('B', 50), repeat('f', 64), 100, now() + interval '10 minutes');
    raise exception 'FAIL: 6th intent accepted';
  exception when raise_exception then
    if sqlerrm <> 'ayn_escrow_rate_limited' then raise; end if;
    raise notice 'ok: per user+escrow intent limit';
  end;
  -- link with a payer different from the expected one: refused
  v_ok := public.ayn_escrow_apply_sync(v_id, 'draft', 'awaiting_funding', 'C' || repeat('E', 55), 'GOTHER' || repeat('D', 50),
    '22222222-2222-4222-8222-222222222222', null, null, null, 'GPLAT' || repeat('P', 51), 'GADMIN' || repeat('Q', 50), 'GRES' || repeat('R', 52));
  if v_ok then raise exception 'FAIL: linked unexpected payer'; end if;
  -- link without roles: refused
  v_ok := public.ayn_escrow_apply_sync(v_id, 'draft', 'awaiting_funding', 'C' || repeat('E', 55), 'GPAYER' || repeat('B', 50),
    '22222222-2222-4222-8222-222222222222', null, null, null, null, null, null);
  if v_ok then raise exception 'FAIL: linked without roles'; end if;
  v_ok := public.ayn_escrow_apply_sync(v_id, 'draft', 'awaiting_funding', 'C' || repeat('E', 55), 'GPAYER' || repeat('B', 50),
    '22222222-2222-4222-8222-222222222222', null, null, null, 'GPLAT' || repeat('P', 51), 'GADMIN' || repeat('Q', 50), 'GRES' || repeat('R', 52));
  if not v_ok then raise exception 'FAIL: valid link refused'; end if;
  -- roles cannot be rewritten later
  v_ok := public.ayn_escrow_apply_sync(v_id, 'awaiting_funding', 'funded', 'C' || repeat('E', 55), 'GPAYER' || repeat('B', 50),
    null, null, null, '5', 'G' || repeat('Z', 55), null, null);
  if v_ok then raise exception 'FAIL: roles rewritten'; end if;
  v_ok := public.ayn_escrow_apply_sync(v_id, 'awaiting_funding', 'funded', 'C' || repeat('E', 55), 'GPAYER' || repeat('B', 50), null, null, null, '5', null, null, null);
  if not v_ok then raise exception 'FAIL: funded refused'; end if;
  v_ok := public.ayn_escrow_apply_sync(v_id, 'funded', 'awaiting_funding', 'C' || repeat('E', 55), 'GPAYER' || repeat('B', 50), null, null, null, null, null, null, null);
  if v_ok then raise exception 'FAIL: backwards transition'; end if;
  v_ok := public.ayn_escrow_apply_sync(v_id, 'funded', 'tampered', 'C' || repeat('E', 55), 'GPAYER' || repeat('B', 50), null, '{"invalid":"x"}', null, null, null, null, null);
  if not v_ok then raise exception 'FAIL: tampered refused'; end if;
  select count(*) into v_n from public.ayn_notifications where kind = 'escrow_tampered';
  if v_n <> 2 then raise exception 'FAIL: tampered notified % users', v_n; end if;
  raise notice 'ok: link, immutability, transitions, both parties notified';
  -- operator reset
  v_ok := public.ayn_escrow_operator_reset(v_id, 'funded', 'short');
  if v_ok then raise exception 'FAIL: reset without note'; end if;
  v_ok := public.ayn_escrow_operator_reset(v_id, 'funded', 'Revisado en stellar.expert: roles intactos.');
  if not v_ok then raise exception 'FAIL: reset refused'; end if;
  select count(*) into v_n from public.ayn_escrow_events where action = 'operator';
  if v_n <> 1 then raise exception 'FAIL: no operator event'; end if;
  raise notice 'ok: operator reset with event';
  -- rate tokens
  for i in 1..3 loop v_ok := public.ayn_escrow_take_rate('22222222-2222-4222-8222-222222222222', 'sync', 3, 60); end loop;
  if public.ayn_escrow_take_rate('22222222-2222-4222-8222-222222222222', 'sync', 3, 60) then raise exception 'FAIL: rate limit'; end if;
  raise notice 'ok: take_rate';
end $$;
reset role;

-- cancel: a second draft with an expected payer; a live deploy intent from ANOTHER address does not block
insert into public.ayn_escrow_requests(id, user_id, merchant_address, amount, asset_issuer, expected_payer_address)
  values ('33333333-3333-4333-8333-333333333333', '11111111-1111-4111-8111-111111111111', 'GMERCHANT' || repeat('A', 47), 1, public.ayn_escrow_usdc_issuer(), 'GPAYER' || repeat('B', 50));
insert into public.ayn_escrow_intents(escrow_id, user_id, action, signer, tx_hash, tx_body_len, predicted_contract_id, expires_at)
  values ('33333333-3333-4333-8333-333333333333', '22222222-2222-4222-8222-222222222222', 'deploy', 'GOTHER' || repeat('D', 50), repeat('9', 64), 100, 'C' || repeat('F', 55), now() + interval '10 minutes');
set role authenticated;
select set_config('request.jwt.claim.sub', '22222222-2222-4222-8222-222222222222', false);
select 'other user cancel -> ' || public.ayn_escrow_cancel('33333333-3333-4333-8333-333333333333');
select set_config('request.jwt.claim.sub', '11111111-1111-4111-8111-111111111111', false);
select 'owner cancel -> ' || public.ayn_escrow_cancel('33333333-3333-4333-8333-333333333333');
select 'public fields -> ' || (select count(*) from public.ayn_public_escrow('33333333-3333-4333-8333-333333333333'));
reset role;
