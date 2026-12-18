# AYNQORA | Security and network boundaries

Network model: **Testnet** for noncustodial transfers and settlement receipts; **Mainnet read-only** for public address inspection. The browser must not label Testnet assets as real-value funds.

## Implemented controls

- Supabase Auth verifies session identity via `auth.getUser` rather than trusting local state. Google OAuth uses the Supabase provider flow; Google Client Secret stays server-side in Supabase.
- Eight live tables in project `miekgftdsorknihtrnoa` have RLS enabled and owner-scoped policies; `anon` does not receive table grants. Users can only select or mutate their own rows where explicitly granted.
- The browser uses only the project URL and a *publishable* Supabase key. There are no privileged server keys or wallet keys in the browser build.
- Regular users cannot write a payment status or transaction proof. The `ayn_confirm_payment` invoker RPC has `EXECUTE` only for service role, performs an atomic transition and uses unique transaction hashes.
- The deployed `verify-payment` Edge Function requires a valid user JWT, checks ownership and rate limits, fetches a successful transaction from **Testnet Horizon**, validates memo/destination/amount/asset/issuer/expiry, then records the receipt via server privileges.
- Noncustodial transfer requires a wallet session on Testnet (Varial, xBull, Albedo, LOBSTR or WalletConnect via Stellar Wallets Kit; legacy Varial extension as fallback), a matching source address, sufficient displayed balance, user approval, matching signed and unsigned transaction hashes and an on-chain submission success.
- SEP-7 QR scan checks scheme and network passphrase. Card-ID and wallet-link parsing validates exact first-party origins and Testnet address shapes. Local camera frames and imported images are parsed on the device, not uploaded to a server. Image-based QR download uses a locally rendered canvas.
- Public Mainnet lookup reads Horizon account data only; it has no signing or submission endpoint.
- `ayn_virtual_cards` is restricted by owner RLS. Authenticated users have SELECT on their own row; INSERT privileges only for `user_id`, `wallet_address`, and `theme`; UPDATE privileges only for `theme` under an owner-only UPDATE policy with both USING and WITH CHECK. Primary key `user_id` still guarantees one card per user. There are no DELETE privileges or permissions to update the public ID, address, network or issuance date. The alias is generated inside PostgreSQL.
- `resolve_ayn_virtual_card(text)` intentionally permits unauthenticated lookup of a high-entropy public card identifier for receiving payments. It returns ONLY the public ID, public Stellar Testnet address and network; it exposes no owner UUID, email, secret or write capability. It has a fixed search path and a strict identifier format. Supabase security advisors warn about its intentional public SECURITY DEFINER access: review this exposure, usage limits and abuse monitoring before introducing real-value payments.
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
- A virtual card can be issued only for an address the user linked **and verified** (SEP-53, below; `ayn_wallets.verified_at` not null). The `ayn_virtual_card_issue_once` INSERT policy, redefined in `20261211050000_card_requires_verified_wallet.sql`, enforces this in the database; the client also hides the issue button and points to **Verificar propiedad** when the wallet is unverified, and translates the policy rejection. The explore/demo workspace does not issue cards. Cards issued before that migration to still-unverified wallets are **not revoked**: they keep resolving publicly (`resolve_ayn_virtual_card`) and receiving payments, because third parties may already hold their QR or link; only new issuance is blocked until the wallet is verified. Rebinding a card is not supported.
- No secret code/PIN is stored, collected or used to authorize card transactions. Future PIN validation must be designed server-side with appropriate slow hashes, rate limits, session checks and wallet signing; never authorize a transfer using a short code alone.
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

Backend only for now (the UI is being built against these endpoints). Design and decisions: `docs/TRUSTLESS_WORK_PLAN.md`. Testnet only, USDC only, platform fee 0 %, single-release with one milestone, Trustless Work API **v2 beta** (`https://beta.api.trustlesswork.com`).

> **Testnet only.** The admin and dispute-resolver wallets keep real power over escrowed funds, and the mitigations below are **not sufficient** for real money. Until Trustless Work confirms that the deployed contracts block `update` once funded (the public source says so, see below), this model is acceptable **only on Testnet**.

Server-only environment variables (Vercel → Settings → Environment Variables, Production and Preview separately):

| Variable | Secret | Purpose |
| --- | --- | --- |
| `TRUSTLESS_WORK_API_KEY` | **yes** | v2 API key (`x-api-key`). If unset, the three payment endpoints return 503 `escrow_disabled`. |
| `TRUSTLESS_WORK_API_URL` | no | Optional; only `https://beta.api.trustlesswork.com` is accepted (allowlist; v1 hosts and Mainnet are refused). |
| `AYNQORA_ESCROW_PLATFORM_ADDRESS` | no | `roles.platform` (receives the 0 % fee). |
| `AYNQORA_ESCROW_ADMIN_ADDRESS` | no | `roles.admin`: can call `update`/`manage_milestones`/`extend_ttl`. Cold wallet, never used in normal flows. |
| `AYNQORA_ESCROW_RESOLVER_ADDRESS` | no | `roles.disputeResolvers[0]`: can redistribute the balance of a disputed escrow. |
| `AYNQORA_ESCROW_FACTORY_CONTRACTS` | no | **Required.** Comma-separated `C...` ids of the TW single-release v2 factory a deploy may invoke. TW does not document it: obtain it from TW (or from the `factory_not_allowed` security log of a first deploy attempt, then confirm with TW). Without it the feature stays off (503). |
| `AYNQORA_ESCROW_WASM_HASHES` | no | Optional allowlist (hex) of escrow WASM hashes accepted in a deploy. |
| `USDC_ISSUER` | no | Optional override of Circle's Testnet USDC issuer (must also match `public.ayn_escrow_usdc_issuer()`). |

The three AYNQORA addresses must be valid and distinct, otherwise the endpoints fail closed (503). No private key of AYNQORA is stored in Vercel or Supabase. `scripts/public-config.mjs` aborts the build if the TW key would end up in `window.AYNQORA_CONFIG`. **Do not rotate** platform/admin/resolver while escrows are open: each linked escrow stores the roles it was deployed with, and a mismatch with the environment blocks its actions (`config_drift`, 409) until reviewed.

### Diagnosing a disabled escrow

After deploying the updated Production variables, open `GET /api/escrow-health`. A disabled response uses HTTP 200 and reports only the first failed check, for example `{"ok":false,"status":"disabled","reason":"invalid_role_address"}`. Fix that check and repeat. The payment endpoints keep their generic 503 response.

| Reason | What to check in Vercel |
| --- | --- |
| `missing_api_key` or `invalid_api_key` | Check the presence and local format of the Trustless Work key. |
| `invalid_api_url` | Use the default Testnet URL. |
| `invalid_role_address` or `overlapping_roles` | Supply three distinct, valid public addresses for platform, admin and resolver. |
| `invalid_usdc_issuer` | Check the Testnet issuer override. |
| `invalid_factory_allowlist` or `invalid_wasm_allowlist` | Check the required factory list and the optional 64-digit hexadecimal hashes. |
| `invalid_supabase_config` | Check `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY` and the separate server secret `SUPABASE_SERVICE_ROLE_KEY`. |
| `invalid_app_domain` | Set `AYNQORA_APP_DOMAIN` to the production hostname without a URL scheme or path. |
| `invalid_config` | Review the configuration validator for an unmapped error. |

The endpoint checks local configuration before querying Soroban. An `ok` result confirms the factory check. It does not authenticate with Trustless Work or Supabase, sign a transaction or confirm payment. Test the complete flow with separate merchant and payer wallets on Testnet.

### Dependency decision: `@stellar/stellar-sdk` 16.4.1 in the backend

The first version inspected unsigned XDRs with a hand-written parser that only checked the envelope type, source account and hash. Because the hash is also supplied by Trustless Work, a malicious or compromised TW could have returned **any** transaction (a SetOptions, an AccountMerge, a payment to a third party, a transfer authorization to anyone) with a matching hash, and the wallet would have been asked to sign it. Parsing Soroban operations, `InvokeContractArgs`, `ScVal` arguments and authorization trees correctly by hand is error-prone, so the backend now depends on **`@stellar/stellar-sdk` pinned to exactly `16.4.1`** (`package.json` without a range, `package-lock.json` committed), the same version the frontend already loads from esm.sh. It is used only to parse and build XDR locally (no network client from the SDK is used: every upstream call keeps our own `fetch` with timeout and `redirect: 'error'`). Bump it deliberately and re-run the tests.

### Controls

- **Authentication:** every endpoint requires a Supabase session (Bearer, validated against `/auth/v1/user`), same origin and a bounded body. The payer therefore needs an AYNQORA account.
- **Server-built payloads:** `/api/escrow-action` builds the TW body from the database row and the environment. The client only chooses the action, its signer address and, for `dispute`/`deliver`, a reason/evidence (1–500 chars; control characters, zero-width and bidi marks, U+2028/2029 and BOM are rejected).
- **Roles:** `deploy` = any authenticated user who is not the merchant (signer ≠ merchant and ≠ AYNQORA wallets) and, if the merchant set `expected_payer_address` on the draft, only that address. The payer user and address are bound when the deployed contract is validated on-chain (and only if it equals the expected payer). `fund` and `approve_release` = that same payer user **and** address. `deliver` = the merchant owner with the request's wallet. `dispute` = payer or merchant. The merchant wallet must be verified (`ayn_wallets.verified_at`) for `deploy` and `deliver`; a wallet that backs an open escrow cannot be unlinked (trigger). No resolve/withdraw endpoints: arbitration is manual from the TW backoffice.
- **Real inspection of every unsigned TW transaction (`api/_lib/escrow-tx.js`)** before it is stored or shown to a wallet: canonical v1 envelope (no fee bump), zero signatures, hash recomputed by the SDK equal to TW's `txHash`, source = signer, no extra signers, fee ≤ 10 XLM, timebounds present with `maxTime` ≤ now + 15 min (+60 s skew), **exactly one** `invokeHostFunction` operation without a different operation source, of type invoke-contract, on the expected contract and function with arguments equal to the database:
  - `deploy`: factory in `AYNQORA_ESCROW_FACTORY_CONTRACTS`, `tw_new_single_release_escrow(signer, wasm_hash, salt, "initialize_escrow", [escrow], constructor_args)`; WASM in the optional allowlist; the predicted contract id is recomputed from factory + salt and must equal TW's `contractId`; the initial escrow struct must have engagementId = row id, amount, fee 0, USDC SAC of the configured issuer, approvers = release signers = [signer], service providers = [merchant], receiver = merchant, platform/admin/resolver from the environment, no observers, one milestone with target 1 and all flags false.
  - `fund`: `row.contract_id.fund_escrow(signer, expected_escrow, amount)` with the stored amount and an `expected_escrow` that matches the stored roles.
  - `approve_release`: `approve_and_release_milestones(signer, [0])`; `deliver`: `change_milestone_status([{0, "completed", evidence}], merchant)`; `dispute`: `dispute_escrow(signer, reason)`.
  - Authorization: exactly one entry, **source-account credentials only**, root invocation identical to the operation. Sub-invocations: `fund` = exactly one `USDC.transfer(payer, contract, amount)` with nothing below it; `deploy` = none, or only `initialize_escrow` on the predicted contract with the same struct [a confirmar]; others = none.
  - Function names and argument order come from the public contract source (`Trustless-Work/trustlesswork-smart-contract-stellar`, branch `single-release-main-v2-cctp`). If TW's deployed ABI differs, the check fails closed (502, "No la firmes") and logs `unexpected_xdr` with the reason.
- **Re-validation before acting (H2):** for `fund`, `approve_release`, `deliver` and `dispute`, `/api/escrow-action` re-reads the contract (`GET /escrow/single-release/v2/{contractId}`) and validates it against the roles stored in the row **before** calling TW; `/api/escrow-submit` does it again **before** consuming the intent and sending. A mismatch marks the escrow `tampered` (event + notification to merchant **and** payer) and answers 409.
- **Single-use intents:** 10-minute intents in `ayn_escrow_intents` (service_role only), limited **before** any TW call (10 per user, 5 per user and escrow, 20 per escrow, every 5 min; the DB trigger re-checks atomically). `/api/escrow-submit` requires the same user, checks that the signed XDR has byte-for-byte the inspected transaction body (same hash) plus only a signature block containing a valid ed25519 signature by the signer, consumes the intent atomically and then sends it. TW's returned `txHash` must equal the intent hash. If TW fails after consumption, the message says the operation must be restarted.
- **State decided by the server only:** `/api/escrow-sync` (and the end of each submit) re-validates the contract (mismatch → `tampered`), reads the **USDC balance directly from Soroban RPC** (`simulateTransaction` of `balance(contract)` on the USDC SAC of the configured issuer, `https://soroban-testnet.stellar.org`; the browser CSP is not involved) and, for `funded`, also requires a fund transaction of this escrow verified on **Horizon**: successful, source = payer, exactly one `invoke_host_function` operation whose `asset_balance_changes` contain one USDC transfer from the payer to the contract for exactly the stored amount. The transition is applied by `ayn_escrow_apply_sync` (service_role only), which re-checks the state machine atomically and stores the roles once at link time (immutable afterwards).
- **Sync access and limits:** only the merchant owner, the bound payer, or (while `draft`/`awaiting_funding`) a user who requested a deploy for that escrow; others get 403. One upstream read per escrow every 5 s and 30 calls per user per minute (`ayn_escrow_take_rate`, 429).
- **Errors and logs:** TW Problem Details are mapped to generic Spanish messages; only TW's `traceId` is echoed. Every upstream call uses a timeout and `redirect: 'error'`; TW bodies are capped at 256 KB while streaming. Security events are logged with `console.warn` as one JSON line (`scope: escrow_security`, `event` in `unexpected_xdr`, `hash_mismatch`, `missing_signer_signature`, `tw_hash_mismatch`, `tampered`), with ids and reason codes only: no PII, XDR, free text or secrets.

### Database (migration `20261211030000_escrow.sql`, **not applied**)

- `ayn_escrow_requests`: RLS; `authenticated` can `select` its own rows and `insert` only `(user_id, merchant_address, amount, asset_code, asset_issuer, concept, network, expected_payer_address)` for a **verified** wallet. `id` is not grantable (always `gen_random_uuid()`); status is forced to `draft`. No client `update`/`delete`. Constraints: valid statuses, `0 < amount <= 1,000,000`, USDC of `ayn_escrow_usdc_issuer()`, fee 0, testnet, unique `contract_id`, payer ≠ merchant, payer = expected payer when set, contract + payer + stored roles required after `draft`. Max 20 open drafts per merchant.
- `ayn_escrow_intents`, `ayn_escrow_events`, `ayn_escrow_rate_events`: RLS on, service_role only.
- `ayn_escrow_apply_sync(...)` and `ayn_escrow_operator_reset(p_id, p_new_status, p_note)`: service_role only. The operator reset moves a reviewed `tampered` escrow back to a state chosen after checking the chain, requires a note (10–500 chars) and records an `operator` event.
- `ayn_escrow_take_rate(...)`: service_role only, atomic per-user rate buckets.
- `ayn_escrow_cancel(p_id)`: SECURITY DEFINER, owner only, `draft` only; refused while a deploy intent that could still be linked (any, or only the expected payer's when one is set) is live or submitted.
- Trigger `ayn_wallet_escrow_guard`: a wallet backing an open escrow cannot be deleted.
- `ayn_public_escrow(p_id)`: SECURITY DEFINER, `search_path = ''`, exact-id lookup; returns `business_name, amount, asset_code, asset_issuer, concept, status, expires_at, merchant_address, wallet_verified, contract_id, payer_address, network, expected_payer_address`. Never `user_id`, `payer_user_id`, email, snapshot or dispute reason.
- `ayn_notifications.kind` gains `escrow_funded|delivered|released|disputed|resolved|tampered`; tampered/disputed/resolved/released also notify the payer.
- The migration was executed, in order after the previous ones, on a **throwaway local Postgres 17** with stubs for Supabase's `auth` schema and roles, and checked with `supabase/tests/escrow_checks.sql` (see the usage in `supabase/tests/local_stubs.sql`). That is not a Supabase project: apply it to a Supabase test project before production.

### Admin and dispute resolver: what is and is not mitigated

- From the public contract source (branch `single-release-main-v2-cctp`, `validate_escrow_property_change_conditions`): `update_escrow` cannot change admin or platform, is refused while disputed, and once `FundedAmount > 0` refuses any change to engagementId, title, description, roles, amount, fee, trustline or memo. **Not confirmed** that beta.api deploys exactly this code. Before funding, the admin can still rewrite roles (AYNQORA would then mark the escrow `tampered` at the next check and refuse to build `fund`).
- The resolver can always redistribute the whole balance of a disputed escrow to any address. AYNQORA cannot prevent that.
- Required before anything beyond Testnet:
  1. Make **admin** and **resolver** each a **2-of-3 multisig** Stellar account (thresholds and signers set on-chain) held by different people.
  2. Publish an **arbitration policy** (deadlines, evidence, possible outcomes, conflict of interest).
  3. **Record the distributions** of every resolution (contract, tx hash, addresses, amounts and the reason) in `ayn_escrow_events` or an equivalent audited log, and show them to both parties.
  4. **Alert both parties** on any `update`, dispute and resolution (the `tampered`, `disputed` and `resolved` notifications cover what AYNQORA observes; TW events/webhooks are phase 2).

### Manual steps for the team (none of this was done by the agent)

1. Generate a **v2** API key at https://backoffice.trustlesswork.com (API Keys → Generate; shown once). Confirm it works against `beta.api`.
2. Ask TW for the single-release v2 **factory contract id** (and ideally the WASM hash) and set `AYNQORA_ESCROW_FACTORY_CONTRACTS` (and `AYNQORA_ESCROW_WASM_HASHES`).
3. Create the platform, admin and resolver Testnet wallets, held by different people; make admin and resolver 2-of-3 multisig accounts. The platform address is also used as the (never signed) source of the Soroban balance simulation, so it must exist on Testnet.
4. Apply `supabase/migrations/20261211030000_escrow.sql` in a Supabase test project first (after the previous migrations), then production.
5. Set the variables above in Vercel (Preview first), redeploy, and check that `/api/escrow-sync` returns 401 without a session and 503 when the key or the factory allowlist is missing.
6. Optional: Vercel Firewall rate limit on `/api/escrow-*` by IP; pg_cron purge of old intents and `ayn_escrow_rate_events`.

Residual risks: admin/resolver power (above); TW's ABI for each action, the trustline field that carries the issuer, the read API shapes and the timebounds TW sets are taken from docs and public source, not from real responses (a mismatch fails closed); a payer who funds outside AYNQORA's intents is not detected as `funded`; without `expected_payer_address`, two users may each deploy a contract for the same draft and only one is linked; Trustless Work v2 is a beta without SLA; **nothing has been tested against the real Trustless Work API**.

## Secrets

Never collect or reveal wallet recovery phrases, seed phrases, secret signing keys, Google OAuth Client Secret, Supabase service role key, or database credentials. Only the **Supabase publishable key** may be exposed publicly; this is intended and remains subject to RLS enforcement.
