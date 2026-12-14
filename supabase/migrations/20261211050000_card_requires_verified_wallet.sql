-- Issuing a virtual card requires a VERIFIED wallet (SEP-53 ownership proof). NOT APPLIED automatically: review and apply manually.
-- Apply AFTER 20261211010000_wallet_ownership.sql (it creates ayn_wallets.verified_at); the other card migrations
-- (20261210162511_aynqora_single_issue_virtual_cards.sql, 20261210192500_aynqora_card_themes.sql) must already be applied.
--
-- Before: the INSERT policy only required a row in ayn_wallets linked to the user with the same public_key, so a card
-- could be issued for an address the user merely typed in (a watch-only, unproven address).
-- After: that row must also have verified_at is not null, i.e. the user proved control of the address by signing the
-- server challenge. verified_at is writable only by service_role (see the ownership migration), so a client cannot self-certify.
--
-- Cards ALREADY issued to unverified wallets are deliberately left untouched (no data change, no revocation):
--   * resolve_ayn_virtual_card keeps resolving them, so QR codes and AYN-... links already shared keep receiving payments;
--   * the owner keeps SELECT and the theme UPDATE they already had (nothing here touches those policies or grants);
--   * only NEW issuance is blocked until the wallet is verified. The primary key on user_id still allows one card per user.
-- Revoking old cards would break payment links that third parties already hold, so it is a separate product decision.
--
-- Column grants are unchanged: authenticated keeps insert (user_id, wallet_address, theme) only; public_id, network
-- and issued_at stay server-generated.

drop policy if exists ayn_virtual_card_issue_once on public.ayn_virtual_cards;
create policy ayn_virtual_card_issue_once
  on public.ayn_virtual_cards for insert to authenticated
  with check (
    (select auth.uid()) = user_id
    and exists (
      select 1 from public.ayn_wallets w
      where w.user_id = (select auth.uid())
        and w.public_key = wallet_address
        and w.network = 'testnet'
        and w.verified_at is not null
    )
  );

-- resolve_ayn_virtual_card is intentionally NOT redefined: public reads of already issued cards must not change.
