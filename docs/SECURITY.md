# AYNQORA v0.3 — Security and threat model

Network: **Stellar Testnet only**. This is a hackathon MVP, not a production banking service.

## Trust boundaries

- Browser auth is verified through Supabase Auth; a client session does not authorize database access by itself.
- PostgreSQL tables are owner-scoped with RLS. The browser uses a **publishable** key; no service role credentials are shipped.
- An individual cannot set `paid`, `transaction_hash` or `confirmed_at`. `authenticated` has no UPDATE privilege on invoice rows.
- The `verify-payment` Edge Function authenticates each request, checks a per-user verification rate limit, fetches a successful *Testnet* transaction and its operations from Horizon, matches memo/destination/amount/asset/issuer, and calls a service-role-only database function to commit confirmation atomically. Unique transaction hashes prevent reuse across invoices.
- Wallet signing takes place in the user's Varial (Freighter) extension. AYNQORA never asks for seed phrases or private keys, and never signs on the server.
- Signing is restricted to the Testnet network passphrase and a matching sender public key. Signed transaction hash is compared with the reviewed unsigned transaction. The UI only reports success when Horizon confirms it.
- QR import only accepts SEP-7 `web+stellar:pay` URIs on Testnet with validated parameters. Other URI schemes and issued assets are rejected in this first QR flow.
- A watch-only address is explicitly **not** evidence of account ownership.

## Limitations and open findings

- No end-to-end signed transaction test has been performed with a live browser wallet; code paths and mocks are tested only. The CDN distribution of the Stellar SDK requires live compatibility verification.
- PostgreSQL migration and Edge Function have not been deployed because a dedicated Supabase project needs paid-plan authorization.
- There is no backend bank/fiat provider; no banking or cash-out capability is claimed.
- Email verification and password-reset URL allowlists must be configured in the *dedicated* Supabase project before signups can function.
- Public Stellar account data is public blockchain data. The signed payment experience should not be marketed as an encrypted bank account.
- Frontend CSP permits inline styles because existing templates contain inline style attributes; future components should migrate to classes so `unsafe-inline` can be removed.
- Dependency supply-chain: browser third-party scripts (CDNs) are pinned but not yet bundled with SRI; prefer a local bundle before real-value deployment.
- Rate limiting of *payment submission* is handled by wallet confirmation and Stellar sequence numbers; further abuse prevention and robust server-side rate limiting are needed for production.
- Manual security testing, penetration testing and multi-user RLS tests are pending a provisioned database.

## Secrets

Never commit or paste `SUPABASE_SERVICE_ROLE_KEY`, Stellar secret keys or mnemonic phrases. The only public build variables are `SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY`. The Edge Function obtains privileged credentials from Supabase's server-side environment.

## Recommended production hardening

- Strict wallet ownership challenge, server-verified account linking, and multi-device sessions.
- Server-side limits and replay detection at the network/transaction level.
- More precise fee/balance/trustline checks, muxed accounts and text memo warnings.
- Safe redirects, secure Cookies and CSRF review per session architecture.
- External audit before use with Mainnet or customer funds.
