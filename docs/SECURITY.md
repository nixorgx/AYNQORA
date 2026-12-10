# AYNQORA | Security and network boundaries

Network model: **Testnet** for noncustodial transfers and settlement receipts; **Mainnet read-only** for public address inspection. The browser must not label Testnet assets as real-value funds.

## Implemented controls

- Supabase Auth verifies session identity via `auth.getUser` rather than trusting local state. Google OAuth uses the Supabase provider flow; Google Client Secret stays server-side in Supabase.
- Seven live tables in project `miekgftdsorknihtrnoa` have RLS enabled and owner-scoped policies; `anon` does not receive table grants. Users can only select or mutate their own rows where explicitly granted.
- The browser uses only the project URL and a *publishable* Supabase key. There are no privileged server keys or wallet keys in the browser build.
- Regular users cannot write a payment status or transaction proof. The `ayn_confirm_payment` invoker RPC has `EXECUTE` only for service role, performs an atomic transition and uses unique transaction hashes.
- The deployed `verify-payment` Edge Function requires a valid user JWT, checks ownership and rate limits, fetches a successful transaction from **Testnet Horizon**, validates memo/destination/amount/asset/issuer/expiry, then records the receipt via server privileges.
- Noncustodial transfer requires a wallet session on Testnet (Varial, xBull, Albedo, LOBSTR or WalletConnect via Stellar Wallets Kit; legacy Varial extension as fallback), a matching source address, sufficient displayed balance, user approval, matching signed and unsigned transaction hashes and an on-chain submission success.
- SEP-7 QR scan checks scheme and network passphrase. Local camera frames and imported images are parsed on the device, not uploaded to a server.
- Public Mainnet lookup reads Horizon account data only; it has no signing or submission endpoint.
- Public exploration pages use local browser persistence only; that storage is not a trusted financial ledger or authenticated account.

## Limitations requiring further work

- No real browser E2E payment between funded accounts has been verified. Most automated tests use mocks and fixtures.
- Google OAuth is configured and the owner reported a successful login. Multi-user login, signout, fresh-browser callback and account isolation still need independent validation. No client secret belongs in the code.
- Additional live two-user RLS authorization tests and password reset/confirmation flow tests are required before production financial deployment.
- Backend verification has a bounded Horizon operation page and rate limit but requires ongoing review of operational failure modes, retention and concurrency. A multi-part native payment with multiple operations should be checked more deeply before financial production use.
- CDN scripts (`@supabase/supabase-js`, `qrcodejs`, `jsQR`, `@stellar/varial-sdk`) are pinned to exact versions and carry Subresource Integrity (`integrity="sha384-..."` with `crossorigin="anonymous"`) in `index.html`. SRI only detects changes to those exact bytes: a hash mismatch blocks the script, so any version bump requires recomputing the hash. The scripts are still not self-hosted, and the Google Fonts stylesheet has no SRI (its content varies by user agent). CSP currently allows inline styles. A fully independently audited build should bundle dependencies and restrict CSP further.
- Stellar Wallets Kit (`@creit.tech/stellar-wallets-kit@2.8.0`) and `xbull-wallet-connect@0.4.0` are loaded on demand from esm.sh with exact versions as dynamic `import()`, so they carry no SRI (SRI cannot be applied to dynamic modules); esm.sh serves immutable builds per URL. Varial and xBull use `?bundle` because esm.sh cannot resolve their CommonJS/UMD dependencies otherwise; all kit modules that share state use the same `?deps=preact@10.29.8`. Wallet network cannot be queried for xBull, Albedo, LOBSTR or WalletConnect: Testnet is enforced by always passing the Testnet passphrase (WalletConnect chain `stellar:testnet` only), by building the transaction with the Testnet passphrase and by Horizon Testnet rejecting signatures from another network. The signed hash must equal the reviewed hash and, when the SDK can verify it, a signature must be valid for the sender key.
- WalletConnect is enabled only if `WALLETCONNECT_PROJECT_ID` (public, 32 hex chars, restrict it by domain in Reown) is set at build time. CSP additions for it: `connect-src wss://relay.walletconnect.org` (relay), `connect-src https://api.web3modal.org` (AppKit wallet list), `frame-src https://verify.walletconnect.org` (hidden attestation iframe created by `verify.register`). Telemetry (`pulse.walletconnect.org`) is intentionally not allowed.
- Hash procedure (re-run whenever a CDN URL changes):
  1. Download the exact URL: `curl -sSL -o file "<url>"`. Check that it does not redirect (`-w '%{num_redirects}'` must be `0`) and that the URL names an exact version or file.
  2. Compute the hash: `echo "sha384-$(openssl dgst -sha384 -binary file | openssl base64 -A)"`.
  3. Put the value in `integrity`, with `crossorigin="anonymous"` on the same `<script>`.
  4. Verify that `npm run build` copies the attributes into `dist/index.html`.
- Current status: all four CDN scripts are exact-version URLs with no redirects, and all four have SRI. `unpkg` URLs are not bundled, so they are verified only by the hash at the pinned version.
- Wallet ownership proof (below) depends on migration `20261211010000_wallet_ownership.sql` and `SUPABASE_SERVICE_ROLE_KEY` being configured; until both are in place, the ownership endpoints answer 503 and `/api/fund-testnet` refuses every wallet (fails closed).
- No fiat bank rails, local banking QR provider, interchange, withdrawal, custody, or Mainnet transfer functionality is implemented.
- Free-tier resource limits, email delivery quotas and fraud/abuse controls require monitoring. Finance production requires external security review and legal/regulatory due diligence.

## Wallet ownership proof (SEP-53)

Linking a G... address no longer suffices for payment requests or Friendbot funding: the user must prove control of the key.

1. `POST /api/wallet-challenge` (Bearer Supabase JWT validated against `/auth/v1/user`; same-origin; wallet must already be linked under the caller's RLS; address must not be verified by another account) issues a canonical text challenge containing domain, account (lowercase email, or `account-<8 hex of user id>` when there is no safe email), user id, address, network, a 32-byte `crypto.randomBytes` nonce and a 5-minute expiry. Only `sha256(nonce)` is stored in `ayn_wallet_challenges`.
2. Before signing, the wallet view shows the account (email), site (host) and address being authorized, and asks the user to check that the wallet shows the same values. The client refuses to sign a challenge whose `Domain` differs from `location.host` or whose `Address` differs from the linked address. The browser then asks the connected wallet (Varial/Freighter `signMessage`, the SEP-53 standard also used by Stellar Wallets Kit) to sign the exact text. SEP-53: `ed25519_sign(sha256("Stellar Signed Message:\n" + message))`. The client checks that the wallet's active account and `signerAddress` match, and normalizes the signature (base64/base64url/hex/legacy Buffer) to canonical padded base64.
3. `POST /api/verify-wallet` re-authenticates the user, parses the message strictly (must equal its canonical rebuild; account, user id, address and domain must match the session and request), checks the stored row (owner, address, nonce hash, expiry, `Issued At` within 60 s of the database `created_at`, unused), **consumes the challenge atomically** (`PATCH ... used_at=is.null`) and only then verifies the signature with `node:crypto` ed25519. Invalid signatures burn the challenge. On success it sets `ayn_wallets.verified_at` with the service role.

Design decisions:
- `@stellar/stellar-sdk` is not a backend dependency; verification uses `node:crypto` (ed25519 SPKI from the raw StrKey bytes, checksum validated) to avoid adding a dependency to a security path.
- Only SEP-53-prefixed signatures are accepted. Wallet builds that sign the raw message (pre-SEP-53) are rejected on purpose.
- Only canonical signature encodings are accepted: padded standard base64 that round-trips byte for byte (rejects non-zero padding bits, url-safe alphabet, missing padding, whitespace) or lowercase hex.
- Small-order public keys are rejected: the key is decompressed and `[8]P` must not be the identity. This covers the identity, the 8-torsion points and non-canonical encodings (`y >= p`), without a hardcoded blocklist.
- Domain in the challenge: `AYNQORA_APP_DOMAIN` when set. With `VERCEL_ENV=production` it is **mandatory**; without it both endpoints answer 503 ("falta el dominio de la aplicacion"). Preview and local dev fall back to the request host. If production is also served from an alias domain, the browser refuses challenges whose domain differs from the host it is on.
- Every upstream call from the ownership endpoints uses `redirect: 'error'`.

Database enforcement (migration `20261211010000_wallet_ownership.sql`):
- `ayn_wallet_challenges`: RLS enabled, no grants or policies for `anon`/`authenticated`; only `service_role`.
- Trigger `ayn_challenge_rate_limit`: max 5 challenges per user per 5 minutes, race-free (per-user `pg_advisory_xact_lock`, `created_at` forced to `now()`). The API maps the `ayn_challenge_rate_limited` error to HTTP 429.
- `ayn_wallets.verified_at`: clients get a column-level INSERT grant without `verified_at`/`created_at`, UPDATE only on `label`, and the INSERT policy requires `verified_at is null`. Only the server sets it.
- Partial unique index `ayn_wallets_verified_public_key` on `(public_key) where verified_at is not null`: an address can be verified by **one** account only. A second account trying to verify a claimed address gets HTTP 409 "Esta direccion ya esta verificada en otra cuenta." (from the pre-check in `/api/wallet-challenge`, or from the index in `/api/verify-wallet` when two accounts race). The first account releases the claim by unlinking the wallet. This tells the second user that the address is claimed; that is acceptable because addresses are public.
- Trigger `ayn_wallet_limit`: max 3 wallets per user (advisory lock per user prevents races).
- `ayn_payment_requests` INSERT policy requires the destination to be one of the caller's verified wallets. The explore/demo workspace (browser-only storage) is unchanged.
- `/api/fund-testnet` only funds wallets with `verified_at` not null.

`SUPABASE_SERVICE_ROLE_KEY` is read only by Vercel Functions (`api/_lib/server.js`), from Vercel environment variables. It must never be placed in `.env.local` used by the frontend build, `src/`, or `config.js`; `scripts/public-config.mjs` aborts the build if the publishable key is a secret key or equals the service-role key, and `serverConfig` refuses to run if both are equal.

### Recommended operations

- **Purge challenges** with pg_cron (Supabase → Database → Extensions → `pg_cron`), for example daily:
  ```sql
  select cron.schedule('ayn-purge-wallet-challenges', '17 3 * * *',
    $$delete from public.ayn_wallet_challenges where expires_at < now() - interval '1 day'$$);
  ```
- **Disable anonymous sign-ins** in Supabase (Authentication → Sign In / Providers → Anonymous). Otherwise anyone can mint sessions and spread challenge, funding and wallet-limit quotas across many accounts.
- **Rate-limit by IP in Vercel Firewall** for `/api/wallet-challenge`, `/api/verify-wallet` and `/api/fund-testnet` (e.g. 20 requests/min per IP). The database limits are per user, not per IP.

Residual risks: a user can still link (but not verify) any address, which is shown as "Sin verificar" and cannot be used for requests or funding; revoking ownership after a key compromise requires unlinking the wallet (deleting the row resets `verified_at`); `/api/fund-testnet` keeps its own fetch helper (Friendbot/Horizon calls do not use `redirect: 'error'`).

## Public payment page (`#/pay/<uuid>`)

Migration `20261211020000_public_pay_page.sql` (apply manually) adds `public.ayn_public_request(p_id uuid)`, `SECURITY DEFINER` with `search_path = ''`, executable by `anon` and `authenticated` only (`revoke all ... from public`).
- It answers an exact id lookup only and returns zero rows for unknown ids; there is no list or search entry point. Request ids are UUID v4 (`gen_random_uuid()`), so they cannot be guessed: holding the link is the capability to see the request. Treat a shared link as public.
- Returned fields: `business_name`, `amount` (text), `asset_code`, `asset_issuer`, `memo`, `concept`, `status`, `expires_at`, `wallet_address`, `network`, `wallet_verified`. Never returned: `user_id`, email, `transaction_hash`, `confirmed_at`, wallet label, business description.
- `wallet_verified` is true only if the destination address has `ayn_wallets.verified_at` for the request owner. The page shows a "Billetera verificada" badge, or a neutral warning when false.
- The browser uses a separate Supabase client with no persisted session. Live detection polls Horizon every 5 s for a successful text-memo transaction to the destination; it only shows "payment detected". `paid` always comes from the server status.
- The function has no rate limit of its own; add Supabase/Vercel edge limits if abuse appears. No CSP change is needed (Supabase and Horizon are already in `connect-src`).

## Escrow ("Cobro con garantia", Trustless Work)

Backend only for now (the UI is pending). Design and decisions: `docs/TRUSTLESS_WORK_PLAN.md`. Testnet only, USDC only, platform fee 0 %, single-release with one milestone, Trustless Work API **v2 beta** (`https://beta.api.trustlesswork.com`).

Server-only environment variables (Vercel → Settings → Environment Variables, Production and Preview separately):

| Variable | Secret | Purpose |
| --- | --- | --- |
| `TRUSTLESS_WORK_API_KEY` | **yes** | v2 API key (`x-api-key`). Feature flag: unset → `/api/escrow-*` answer 503 `escrow_disabled`. |
| `TRUSTLESS_WORK_API_URL` | no | Optional; only `https://beta.api.trustlesswork.com` is accepted (allowlist; v1 hosts and Mainnet are refused). |
| `AYNQORA_ESCROW_PLATFORM_ADDRESS` | no | `roles.platform` (receives the 0 % fee). |
| `AYNQORA_ESCROW_ADMIN_ADDRESS` | no | `roles.admin`: can rewrite escrow properties with `update`. Cold wallet, never used in normal flows. |
| `AYNQORA_ESCROW_RESOLVER_ADDRESS` | no | `roles.disputeResolvers[0]`: can redistribute the balance of a disputed escrow. |
| `USDC_ISSUER` | no | Optional override of Circle's Testnet USDC issuer (must also match `public.ayn_escrow_usdc_issuer()`). |

The three AYNQORA addresses must be valid and distinct, otherwise the endpoints fail closed (503). No private key of AYNQORA is stored in Vercel or Supabase. `scripts/public-config.mjs` aborts the build if the TW key would end up in `window.AYNQORA_CONFIG`.

Controls:
- **Authentication:** every endpoint requires a Supabase session (Bearer, validated against `/auth/v1/user`), same origin and a bounded body. The payer therefore needs an AYNQORA account (change from the plan, which proposed anonymous payers).
- **Server-built payloads:** `/api/escrow-action` builds the Trustless Work body from the database row and the environment. The client only chooses the action, its signer address and, for `dispute`/`deliver`, a reason/evidence (1–500 chars, control and bidi characters rejected). Roles, amount, asset, receiver and contract id never come from the client.
- **Roles:** `deploy` = any authenticated user who is not the merchant (signer ≠ merchant and ≠ AYNQORA wallets); the payer user and address are bound to the escrow only when the deployed contract is validated on-chain. `fund` and `approve_release` = that same payer user **and** address. `deliver` = the merchant owner with the request's wallet. `dispute` = payer or merchant. The merchant wallet must have `ayn_wallets.verified_at` for every action. No resolve/withdraw endpoints: arbitration is manual from the Trustless Work backoffice (MVP decision).
- **Untrusted TW responses:** each unsigned XDR is decoded without new dependencies (`api/_lib/stellar-xdr.js`): it must be a v1 envelope with zero signatures, its source account must be the expected signer and `sha256(networkId(Testnet) || envelope)` must equal the `txHash` TW returned. Otherwise the wallet never sees it (502).
- **Single-use intents:** 10-minute intents in `ayn_escrow_intents` (service_role only). `/api/escrow-submit` requires the same user, checks that the signed XDR has byte-for-byte the intent's transaction body (same hash) plus only a signature block containing a valid ed25519 signature by the intent signer (verified with `node:crypto`), consumes the intent atomically (`submitted_at is.null`) and then sends it with `POST /stellar/send-transaction`. The returned `txHash` must equal the intent hash.
- **State decided by the server only:** `/api/escrow-sync` (and the end of each submit) reads the contract (`GET /escrow/single-release/v2/{contractId}`), re-validates engagementId, USDC issuer, amount, fee 0, all roles, no observers and one milestone on every sync (mismatch → `tampered`, actions blocked), reads the on-chain balance (`GET /escrow/single-release/v2/escrow-balances`) and, for `funded`, also requires a fund transaction of this escrow confirmed `successful` on Horizon Testnet with the payer as source. The transition is applied by `ayn_escrow_apply_sync` (service_role only), which re-checks the state machine atomically. Syncs are throttled to one upstream read per escrow every 5 s.
- **Errors:** TW Problem Details are mapped to generic Spanish messages; only TW's `traceId` (a correlation id) is echoed. Every upstream call uses a timeout and `redirect: 'error'`.

Database (migration `20261211030000_escrow.sql`, **not applied**):
- `ayn_escrow_requests`: RLS; `authenticated` can `select` its own rows and `insert` only `(id, user_id, merchant_address, amount, asset_code, asset_issuer, concept, network)` for a **verified** wallet; status is forced to `draft`. No client `update`/`delete`. Constraints: valid statuses, `0 < amount <= 1,000,000`, USDC of `ayn_escrow_usdc_issuer()`, fee 0, testnet, unique `contract_id`, payer ≠ merchant, linked contract required after `draft`. Max 20 open drafts per merchant (trigger with advisory lock).
- `ayn_escrow_intents` / `ayn_escrow_events`: RLS on, no client grants (service_role only). Intent trigger locks the escrow row, refuses closed escrows and limits 10 intents per user and 20 per escrow every 5 minutes (→ HTTP 429).
- `ayn_escrow_cancel(p_id)`: SECURITY DEFINER, owner only, `draft` only and only if no deploy intent is live or submitted.
- `ayn_public_escrow(p_id)`: SECURITY DEFINER, `search_path = ''`, exact-id lookup for the future public page; returns `business_name, amount, asset_code, asset_issuer, concept, status, expires_at, merchant_address, wallet_verified, contract_id, payer_address, network`. Never `user_id`, `payer_user_id`, email, snapshot or dispute reason.
- `ayn_notifications.kind` gains `escrow_funded|delivered|released|disputed|resolved|tampered`.

Manual steps for the team (none of this was done by the agent):
1. Generate a **v2** API key at https://backoffice.trustlesswork.com (API Keys → Generate; shown once). Confirm it works against `beta.api` (v1 and v2 keys are not interchangeable).
2. Create three Testnet wallets (platform, admin, resolver) held by different people; fund them with Friendbot and add a USDC trustline to the resolver if it may ever receive funds. Keep admin/resolver seeds offline: the resolver can redirect a disputed balance and the admin can rewrite escrow properties.
3. Apply `supabase/migrations/20261211030000_escrow.sql` in a test project first (after the previous migrations), then production.
4. Set the variables above in Vercel (Preview first), redeploy, and check that `/api/escrow-sync` returns 401 without a session and 503 when the key is removed.
5. Optional: Vercel Firewall rate limit on `/api/escrow-*` by IP; pg_cron purge of expired, unsubmitted intents.

Residual risks: the resolver and admin wallets hold real power over escrowed funds (see the plan, §5 and §11); a payer who funds a contract outside AYNQORA's intents is not detected as `funded` (conservative); two users may each deploy a contract for the same draft; only one is linked, and the other contract stays outside AYNQORA (it holds funds only if its payer funds it directly, and then must dispute to recover them); sync is open to any authenticated user who knows the escrow id (returns only public fields); Trustless Work v2 is a beta without SLA; nothing has been tested against the real Trustless Work API.

## Secrets

Never collect or reveal wallet recovery phrases, seed phrases, secret signing keys, Google OAuth Client Secret, Supabase service role key, or database credentials. Only the **Supabase publishable key** may be exposed publicly; this is intended and remains subject to RLS enforcement.
