-- Behavioral checks of 20261211050000_card_requires_verified_wallet.sql on a THROWAWAY local database (see local_stubs.sql).
-- Needs the card migrations (20261210162511, 20261210192500) and the ownership migration applied first; it creates its own users.
\set ON_ERROR_STOP 1
insert into auth.users values ('66666666-6666-4666-8666-666666666666'), ('77777777-7777-4777-8777-777777777777'), ('88888888-8888-4888-8888-888888888888');
-- 66: verified wallet; 77: linked but unverified wallet; 88: unverified wallet that already holds a card (issued before the change)
insert into public.ayn_wallets(user_id, public_key, verified_at) values
  ('66666666-6666-4666-8666-666666666666', 'GCARDVER' || repeat('A', 48), now()),
  ('77777777-7777-4777-8777-777777777777', 'GCARDUNV' || repeat('B', 48), null),
  ('88888888-8888-4888-8888-888888888888', 'GCARDOLD' || repeat('C', 48), null);
-- card issued before the migration to the unverified wallet of 88 (seeded as table owner)
insert into public.ayn_virtual_cards(user_id, wallet_address, public_id)
  values ('88888888-8888-4888-8888-888888888888', 'GCARDOLD' || repeat('C', 48), 'AYN-00000000000000000001');

set role authenticated;
select set_config('request.jwt.claim.sub', '77777777-7777-4777-8777-777777777777', false);
do $$ begin
  -- unverified wallet: issuance is rejected by RLS
  begin
    insert into public.ayn_virtual_cards(user_id, wallet_address)
      values ('77777777-7777-4777-8777-777777777777', 'GCARDUNV' || repeat('B', 48));
    raise exception 'FAIL: card issued to an unverified wallet';
  exception when sqlstate '42501' then
    raise notice 'ok: unverified wallet cannot issue a card';
  end;
  -- an address that belongs to someone else (even a verified one) cannot be used
  begin
    insert into public.ayn_virtual_cards(user_id, wallet_address)
      values ('77777777-7777-4777-8777-777777777777', 'GCARDVER' || repeat('A', 48));
    raise exception 'FAIL: card issued to another user''s verified address';
  exception when sqlstate '42501' then
    raise notice 'ok: foreign verified address cannot be used';
  end;
  -- an address with no ayn_wallets row at all
  begin
    insert into public.ayn_virtual_cards(user_id, wallet_address)
      values ('77777777-7777-4777-8777-777777777777', 'GNOROW' || repeat('D', 50));
    raise exception 'FAIL: card issued to an unlinked address';
  exception when sqlstate '42501' then
    raise notice 'ok: unlinked address cannot be used';
  end;
  -- a client cannot self-certify the wallet either
  begin
    update public.ayn_wallets set verified_at = now() where user_id = '77777777-7777-4777-8777-777777777777';
    raise exception 'FAIL: client updated verified_at';
  exception when insufficient_privilege then
    raise notice 'ok: client cannot set verified_at';
  end;
end $$;
reset role;

set role authenticated;
select set_config('request.jwt.claim.sub', '66666666-6666-4666-8666-666666666666', false);
do $$ declare v_id text; begin
  -- plain INSERT (no RETURNING: the owner SELECT policy is not what is under test here)
  insert into public.ayn_virtual_cards(user_id, wallet_address, theme)
    values ('66666666-6666-4666-8666-666666666666', 'GCARDVER' || repeat('A', 48), 'ocean');
  select public_id into v_id from public.ayn_virtual_cards where user_id = '66666666-6666-4666-8666-666666666666';
  if v_id !~ '^AYN-[0-9A-F]{20}$' then raise exception 'FAIL: public_id not server-generated'; end if;
  raise notice 'ok: verified wallet can issue a card';
  begin
    insert into public.ayn_virtual_cards(user_id, wallet_address)
      values ('66666666-6666-4666-8666-666666666666', 'GCARDVER' || repeat('A', 48));
    raise exception 'FAIL: second card issued';
  exception when unique_violation then
    raise notice 'ok: still one card per user';
  end;
end $$;
reset role;

-- cards issued before the migration keep working: public resolution, owner read and theme update
set role anon;
do $$ declare v_n int; begin
  select count(*) into v_n from public.resolve_ayn_virtual_card('AYN-00000000000000000001')
    where wallet_address = 'GCARDOLD' || repeat('C', 48);
  if v_n <> 1 then raise exception 'FAIL: pre-existing card no longer resolves'; end if;
  raise notice 'ok: pre-existing card still resolves publicly';
end $$;
reset role;

set role authenticated;
select set_config('request.jwt.claim.sub', '88888888-8888-4888-8888-888888888888', false);
do $$ declare v_n int; begin
  select count(*) into v_n from public.ayn_virtual_cards where user_id = '88888888-8888-4888-8888-888888888888';
  if v_n <> 1 then raise exception 'FAIL: owner cannot read the pre-existing card'; end if;
  update public.ayn_virtual_cards set theme = 'onyx' where user_id = '88888888-8888-4888-8888-888888888888';
  if not found then raise exception 'FAIL: owner cannot update the theme of the pre-existing card'; end if;
  raise notice 'ok: pre-existing card stays readable and its theme editable by the owner';
end $$;
reset role;
