# AYNQORA | Security and network boundaries

Network model: **Testnet** for noncustodial transfers and settlement receipts; **Mainnet read-only** for public address inspection. The browser must not label Testnet assets as real-value funds.

## Implemented controls

- Supabase Auth verifies session identity via `auth.getUser` rather than trusting local state. Google OAuth uses the Supabase provider flow; Google Client Secret stays server-side in Supabase.
- Eight live tables in project `miekgftdsorknihtrnoa` have RLS enabled and owner-scoped policies; `anon` does not receive table grants. Users can only select or mutate their own rows where explicitly granted.
- The browser uses only the project URL and a *publishable* Supabase key. There are no privileged server keys or wallet keys in the browser build.
- Regular users cannot write a payment status or transaction proof. The `ayn_confirm_payment` invoker RPC has `EXECUTE` only for service role, performs an atomic transition and uses unique transaction hashes.
- The deployed `verify-payment` Edge Function requires a valid user JWT, checks ownership and rate limits, fetches a successful transaction from **Testnet Horizon**, validates memo/destination/amount/asset/issuer/expiry, then records the receipt via server privileges.
- Noncustodial transfer requires a Varial extension session on Testnet, a matching source address, sufficient displayed balance, user approval, matching signed and unsigned transaction hashes and an on-chain submission success.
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
- QR/Wallet CDN scripts are pinned but not locally bundled or secured with SRI, and CSP currently allows inline styles. A fully independently audited build should bundle dependencies and restrict CSP further.
- Watch-only wallet linking does not establish ownership of a public key; account-signature proof of ownership is not yet provided. A virtual card can be issued only for an address the user already linked, but this is not independent proof of its ownership. Rebinding a card is not supported, so verify the address before issuing.
- No secret code/PIN is stored, collected or used to authorize card transactions. Future PIN validation must be designed server-side with appropriate slow hashes, rate limits, session checks and wallet signing; never authorize a transfer using a short code alone.
- No fiat bank rails, local banking QR provider, interchange, withdrawal, custody, or Mainnet transfer functionality is implemented.
- Free-tier resource limits, email delivery quotas and fraud/abuse controls require monitoring. Finance production requires external security review and legal/regulatory due diligence.

## Secrets

Never collect or reveal wallet recovery phrases, seed phrases, secret signing keys, Google OAuth Client Secret, Supabase service role key, or database credentials. Only the **Supabase publishable key** may be exposed publicly; this is intended and remains subject to RLS enforcement.
