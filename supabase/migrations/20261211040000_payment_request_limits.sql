-- Abuse limits for payment requests (public.ayn_payment_requests), enforced in the database so a scripted
-- authenticated client cannot bypass the UI and insert in a loop.
--   * max 30 inserts per user in any 10 minutes (counts every status; created_at is forced to now() so a client
--     cannot backdate rows to dodge the window);
--   * max 200 open requests per user (status 'pending' and not yet expired).
-- A per-user advisory lock serializes concurrent inserts, so the counts cannot be raced past the limits.
-- Same pattern as ayn_challenge_rate_limit (20261211010000) and ayn_escrow_request_guard (20261211030000).
-- Errors carry a stable marker that src/data.js maps to a user-facing message:
--   'ayn_request_rate_limited'  (P0001)  -> too many requests in a short time
--   'ayn_request_pending_limit' (P0001)  -> too many open requests
--
-- Short expiry for POS charges ("Cobrar"): the client sends expires_at (now + 30 min) in the INSERT. The existing
-- policy ayn_request_insert and table-level INSERT grant already allow it; the core check expires_at > created_at
-- still applies. No change to the policy is needed.
create or replace function public.ayn_payment_request_limits() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('ayn_payment_requests:' || new.user_id::text));
  new.created_at := pg_catalog.now();
  if (select count(*) from public.ayn_payment_requests r
      where r.user_id = new.user_id and r.created_at > pg_catalog.now() - interval '10 minutes') >= 30 then
    raise exception 'ayn_request_rate_limited: demasiadas solicitudes en poco tiempo' using errcode = 'P0001';
  end if;
  if (select count(*) from public.ayn_payment_requests r
      where r.user_id = new.user_id and r.status = 'pending' and r.expires_at > pg_catalog.now()) >= 200 then
    raise exception 'ayn_request_pending_limit: demasiadas solicitudes pendientes' using errcode = 'P0001';
  end if;
  return new;
end;
$$;
revoke all on function public.ayn_payment_request_limits() from public, anon, authenticated;

drop trigger if exists ayn_payment_request_limits on public.ayn_payment_requests;
create trigger ayn_payment_request_limits before insert on public.ayn_payment_requests
  for each row execute function public.ayn_payment_request_limits();
