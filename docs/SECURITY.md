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
- Watch-only wallet linking does not establish ownership of a public key; account-signature proof of ownership is not yet provided.
- No fiat bank rails, local banking QR provider, interchange, withdrawal, custody, or Mainnet transfer functionality is implemented.
- Free-tier resource limits, email delivery quotas and fraud/abuse controls require monitoring. Finance production requires external security review and legal/regulatory due diligence.

## Secrets

Never collect or reveal wallet recovery phrases, seed phrases, secret signing keys, Google OAuth Client Secret, Supabase service role key, or database credentials. Only the **Supabase publishable key** may be exposed publicly; this is intended and remains subject to RLS enforcement.
