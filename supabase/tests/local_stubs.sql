-- Minimal Supabase stand-ins for a THROWAWAY local Postgres (never run against the project database).
-- Usage (from the repo root, Postgres 15+ installed locally):
--   initdb -D /tmp/aynpg -U postgres -A trust && pg_ctl -D /tmp/aynpg -o "-p 55432" start
--   createdb -h localhost -p 55432 -U postgres t1
--   psql -h localhost -p 55432 -U postgres -d t1 -v ON_ERROR_STOP=1 -f supabase/tests/local_stubs.sql \
--     -f supabase/migrations/20261210013000_aynqora_core.sql -f supabase/migrations/20261210162511_aynqora_single_issue_virtual_cards.sql \
--     -f supabase/migrations/20261210192500_aynqora_card_themes.sql -f supabase/migrations/20261211000000_profiles_language.sql \
--     -f supabase/migrations/20261211010000_wallet_ownership.sql -f supabase/migrations/20261211020000_public_pay_page.sql \
--     -f supabase/migrations/20261211030000_escrow.sql -f supabase/migrations/20261211040000_payment_request_limits.sql \
--     -f supabase/migrations/20261211050000_card_requires_verified_wallet.sql \
--     -f supabase/tests/escrow_checks.sql -f supabase/tests/payment_request_checks.sql -f supabase/tests/card_verified_wallet_checks.sql
-- Expected: a series of "ok: ..." notices (escrow, payment-request limit and verified-wallet card checks), "other user cancel -> false", "owner cancel -> true", "public fields -> 1".
do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role nologin bypassrls; end if;
end $$;
create schema auth;
create table auth.users (id uuid primary key);
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
grant usage on schema auth to anon, authenticated, service_role;
grant execute on function auth.uid() to anon, authenticated, service_role;
grant usage on schema public to anon, authenticated, service_role;
