# AYNQORA | Security and network boundaries

Network model: **Testnet** for noncustodial transfers and settlement receipts; **Mainnet read-only** for public address inspection. The browser must not label Testnet assets as real-value funds.

## Implemented controls

- Supabase Auth verifies session identity via `auth.getUser` rather than trusting local state. Google OAuth uses the Supabase provider flow; Google Client Secret stays server-side in Supabase.
- Seven live tables in project `miekgftdsorknihtrnoa` have RLS enabled and owner-scoped policies; `anon` does not receive table grants. Users can only select or mutate their own rows where explicitly granted.
- The browser uses only the project URL and a *publishable* Supabase key. There are no privileged server keys or wallet keys in the browser build.
- Regular users cannot write a payment status or transaction proof. The `ayn_confirm_payment` invoker RPC has `EXECUTE` only for service role, performs an atomic transition and uses unique transaction hashes.
- The deployed `verify-payment` Edge Function requires a valid user JWT, checks ownership and rate limits, fetches a successful transaction from **Testnet Horizon**, validates memo/destination/amount/asset/issuer/expiry, then records the receipt via server privileges.
- Noncustodial transfer requires a Varial extension session on Testnet, a matching source address, sufficient displayed balance, user approval, matching signed and unsigned transaction hashes and an on-chain submission success.
- SEP-7 QR scan checks scheme and network passphrase. Local camera frames and imported images are parsed on the device, not uploaded to a server.
- Public Mainnet lookup reads Horizon account data only; it has no signing or submission endpoint.
- Public exploration pages use local browser persistence only; that storage is not a trusted financial ledger or authenticated account.

## Limitations requiring further work

- No real browser E2E payment between funded accounts has been verified. Most automated tests use mocks and fixtures.
- Google OAuth is configured and the owner reported a successful login. Multi-user login, signout, fresh-browser callback and account isolation still need independent validation. No client secret belongs in the code.
- Additional live two-user RLS authorization tests and password reset/confirmation flow tests are required before production financial deployment.
- Backend verification has a bounded Horizon operation page and rate limit but requires ongoing review of operational failure modes, retention and concurrency. A multi-part native payment with multiple operations should be checked more deeply before financial production use.
- CDN scripts (`@supabase/supabase-js`, `qrcodejs`, `jsQR`, `@stellar/varial-sdk`) are pinned to exact versions and carry Subresource Integrity (`integrity="sha384-..."` with `crossorigin="anonymous"`) in `index.html`. SRI only detects changes to those exact bytes: a hash mismatch blocks the script, so any version bump requires recomputing the hash. The scripts are still not self-hosted, and the Google Fonts stylesheet has no SRI (its content varies by user agent). CSP currently allows inline styles. A fully independently audited build should bundle dependencies and restrict CSP further.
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

1. `POST /api/wallet-challenge` (Bearer Supabase JWT validated against `/auth/v1/user`; same-origin; wallet must already be linked under the caller's RLS) issues a canonical text challenge containing domain, user id, address, network, a 32-byte `crypto.randomBytes` nonce and a 5-minute expiry. Only `sha256(nonce)` is stored in `ayn_wallet_challenges`. Max 5 challenges per user per 5 minutes.
2. The browser asks the connected wallet (Varial/Freighter `signMessage`, the SEP-53 standard also used by Stellar Wallets Kit) to sign the exact text. SEP-53: `ed25519_sign(sha256("Stellar Signed Message:\n" + message))`. The client checks that the wallet's active account and `signerAddress` match the linked address, and normalizes the returned signature (base64 string; legacy Buffer output is converted) to base64.
3. `POST /api/verify-wallet` re-authenticates the user, parses the message strictly (must equal its canonical rebuild; user id, address and domain must match the caller/request), checks the stored row (owner, address, nonce hash, expiry, unused), **consumes the challenge atomically** (`PATCH ... used_at=is.null`) and only then verifies the signature with `node:crypto` ed25519 (StrKey decoded with checksum). Invalid signatures burn the challenge. On success it sets `ayn_wallets.verified_at` with the service role.

Design decisions:
- `@stellar/stellar-sdk` is not a backend dependency; verification uses `node:crypto` (ed25519 SPKI from the raw StrKey bytes) to avoid adding a dependency to a security path. Tests cross-check with keys generated by `node:crypto` and SEP-53 digests.
- Only SEP-53-prefixed signatures are accepted. Wallet builds that sign the raw message (pre-SEP-53) are rejected on purpose.
- Domain in the challenge is `AYNQORA_APP_DOMAIN` when set (recommended in production), otherwise the request host. Preview deployments therefore produce challenges bound to their own host.

Database enforcement (migration `20261211010000_wallet_ownership.sql`):
- `ayn_wallet_challenges`: RLS enabled, no grants or policies for `anon`/`authenticated`; only `service_role`.
- `ayn_wallets.verified_at`: clients get a column-level INSERT grant without `verified_at`/`created_at`, UPDATE only on `label`, and the INSERT policy requires `verified_at is null`. Only the server sets it.
- Trigger `ayn_wallet_limit`: max 3 wallets per user (advisory lock per user prevents races).
- `ayn_payment_requests` INSERT policy requires the destination to be one of the caller's verified wallets. The explore/demo workspace (browser-only storage) is unchanged.
- `/api/fund-testnet` only funds wallets with `verified_at` not null.

`SUPABASE_SERVICE_ROLE_KEY` is read only by Vercel Functions (`api/_lib/server.js`), from Vercel environment variables. It must never be placed in `.env.local` used by the frontend build, `src/`, or `config.js`; `scripts/public-config.mjs` aborts the build if the publishable key is a secret key or equals the service-role key, and `serverConfig` refuses to run if both are equal.

Residual risks: a user can still link (but not verify) any address, which is shown as "Sin verificar" and cannot be used for requests or funding; expired/used challenge rows are not purged automatically (add a scheduled cleanup); revoking ownership after a key compromise requires unlinking the wallet (deleting the row resets `verified_at`).

## Secrets

Never collect or reveal wallet recovery phrases, seed phrases, secret signing keys, Google OAuth Client Secret, Supabase service role key, or database credentials. Only the **Supabase publishable key** may be exposed publicly; this is intended and remains subject to RLS enforcement.
