# AYNQORA

**Secure, noncustodial payments and QR requests on Stellar.**

![AYNQORA original logomark](./assets/aynqora-original-mark.png)

**Live:** https://aynqora.vercel.app  
**Source:** https://github.com/nixorgx/AYNQORA  
**Release:** v0.9 — six fully functional chip-free virtual-card designs (original + five new styles), persistent per-account preferences and QR-first Stellar Testnet payments. Mainnet remains read-only.

AYNQORA combines wallet connection, signed Stellar transactions, SEP-7 payment requests, QR scanning, blockchain receipts, a personal account and merchant payment records in a single responsive experience. The original AYNQORA logo, Sora/Inter typography and turquoise/navy/gold identity are retained. The website offers Spanish, English, Portuguese and French, with a compact hamburger navigation.

## Available user journeys

| Journey | Route | Network / trust model |
| --- | --- | --- |
| Public website | `#/` | Marketing and onboarding, no authentication needed |
| Register / sign in / reset | `#/register`, `#/login`, `#/forgot` | Supabase Auth, verified server-side identity |
| Google sign-in | `#/login`, `#/register` | Supabase OAuth; login correctly completed according to project owner's browser verification |
| Private account | `#/app/overview` | Authenticated session and PostgreSQL RLS |
| Linked wallet | `#/app/wallet` | Public address stored under user identity (watch-only), optional Varial extension authorization |
| Activate a new Testnet account | `#/app/wallet` | A signed-in user links a G-address, then uses **Solicitar XLM gratis**. The same-origin API checks the session, wallet ownership and Horizon 404 before contacting Friendbot. |
| Virtual AYNQORA Card | `#/app/card` | One card per authenticated account, issued once using a server-generated public ID, permanently attached to a linked Testnet address |
| Card personalization | `#/app/card` | Six selectable HTML/CSS card faces (Original, Océano, Perla, Aurora, Ónix, Esmeralda) using the official original logo. The chosen theme persists per user in Supabase; existing card ID, linked address and QR are unchanged. |
| Pay by card ID | `#/pay/AYN-...` or `#/app/send` | Public card-ID lookup resolves only a Stellar Testnet destination; users enter an amount and authorize with Varial |
| Send XLM | `#/app/send` | Stellar **Testnet** only; Varial signs on user device; network success required |
| Receive with QR | `#/app/receive` / `#/explore/receive` | Automatic permanent QR: registered card ID if issued; otherwise public wallet address, with payment amount entered by sender |
| One-step amount-specific QR | `#/app/receive` / `#/explore/receive` | Generates a SEP-7 XLM request with unique memo, stored in Supabase for signed-in users or locally in guest mode |
| Public wallet QR link | `#/pay-wallet/G...` | Public receiver address with sender-entered XLM amount; transfer still needs owner-controlled Varial signing |
| Payment request + QR | `#/app/requests` | SEP-7/Testnet invoices, PostgreSQL owner-scoped storage |
| Scan QR | `#/app/scan` | Camera, automatic image import decoding, pasted URLs and card IDs; supports SEP-7, virtual card and wallet pay links |
| Transactions | `#/app/transactions` | Verified, public Stellar Testnet ledger history |
| Business | `#/app/business` | Merchant identity and transaction reconciliation records |
| Explore without signing in | `#/explore/overview` | Public Testnet tools; account/address/invoice preferences remain in current browser only |
| Inspect an active Mainnet account | `#/app/wallet` or `#/explore/wallet` | **Read-only:** actual Mainnet account data from public Horizon, no signing or sending |

A watch-only address is not proof of its owner's identity. Issuing a virtual card does not add such proof; users must attach an address that they truly control, because the destination is immutable. Database `user_id` is the primary key, so a signed-in user can issue only one card. The owner may update **only** the `theme` column; there are no privileges to update or delete the card ID, wallet address or other card attributes. The blockchain is the source of truth for confirmed transfers. Privately stored requests are verified through the Supabase Edge Function before marked paid.

**Card clarification:** AYNQORA Card is a public payment identity, not a bank-issued debit/credit card, PAN or CVV. The identifier is a server-generated random alias, not encryption of a Stellar secret key. All six card designs are visual, chip-free representations of the same payment identity; they show neither fictitious card-account numbers nor CVVs or expiry dates. A card's QR opens a payment page; it cannot spend funds. An additional transfer PIN/secret code is not implemented in v0.8; payments still require signing with Varial.

**Network clarification:** Transfers supported by the current release use Stellar Testnet, whose assets have **no monetary value**. Friendbot is a one-time activation faucet for **new** accounts on Testnet; it does not top up existing accounts or provide money. Actual Mainnet funds can be **viewed**, not transferred. This release does not provide fiat deposits/withdrawals, bank QR integration, custody, card processing or Mainnet settlement. Do not mistake the public exploration workspace for an authenticated bank account.

## Architecture

| Layer | Implementation |
| --- | --- |
| Frontend | ES modules, modern CSS, accessible drawer and responsive layouts |
| Identity | Supabase Auth: email/password; Google OAuth code with provider configuration pending |
| Database | Supabase Free project `miekgftdsorknihtrnoa`; 8 PostgreSQL tables, explicit RLS and grants |
| Confirmation API | `verify-payment` Edge Function (JWT authenticated), validates Testnet tx, memo, amount, destination, network and ledger status |
| Wallet | Varial (former Freighter); user reviews/signs without disclosing secret key |
| Blockchain | Stellar Testnet Horizon; Mainnet Horizon only for read-only lookup |
| QR | SEP-7 and AYNQORA card/wallet payment links; auto-generated permanent receive QR; one-step invoices; native BarcodeDetector or jsQR |
| QR exports | PNG download using local canvas; native Web Share API for links with clipboard fallback. No new third-party services. |
| Public virtual-card resolver | `resolve_ayn_virtual_card(text)` is a narrowly scoped read-only RPC returning public card ID, Testnet address and network, without exposing the owner's user ID |
| Hosting | Vercel, GitHub `main` production deployments |
| Testnet activation API | Vercel Function `POST /api/fund-testnet`; only for authenticated users and wallets associated with their profile; checks Horizon before calling official Friendbot |

The application uses only public `SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY` in Vercel. Never commit the service-role key, database credentials, wallet secret keys or recovery phrases. Google OAuth Client Secret belongs only in Supabase dashboard, never in the website.

## Google sign-in configuration

**Google sign-in is configured in Supabase; the project owner confirmed successful Google sign-in in the deployed site on December 9, 2026.** The following steps document configuration for maintainers: [docs/GOOGLE_OAUTH.md](./docs/GOOGLE_OAUTH.md).

Create a Google Cloud OAuth 2.0 web client and allow:

- **Authorized JavaScript origin:** `https://aynqora.vercel.app`
- **Authorized redirect URI:** `https://miekgftdsorknihtrnoa.supabase.co/auth/v1/callback`

Set Client ID/Secret in **Supabase Dashboard → Authentication → Sign In / Providers → Google**. Verify **Authentication → URL Configuration** site URL `https://aynqora.vercel.app` and redirect allowlist `https://aynqora.vercel.app/**`. Do not paste OAuth secrets in GitHub or ChatGPT.

## Running locally

Node.js 22.x required. Frontend modules use pinned CDN packages; internet is required for auth SDK, QR libraries and wallet adapter.

```bash
cp .env.example .env.local
# Set only SUPABASE_URL and SUPABASE_PUBLISHABLE_KEY for your own Supabase project.
npm run dev
npm run check
npm test
npm run build
```

Open http://127.0.0.1:5173. Vercel builds `dist/` using `vercel.json` and Git integration. The standalone local dev server only serves static assets; test `/api/fund-testnet` through a Vercel deployment or a properly configured `vercel dev` environment.

## Deployment and technical verification

- Supabase owner-scope migration was applied to project `miekgftdsorknihtrnoa` and all eight tables have RLS enabled.
- `verify-payment` Edge Function is deployed with JWT checking; confirm-only RPC is restricted to `service_role`.
- The Vercel project `aynqora` builds with a Supabase URL and browser-safe publishable key; secrets are never bundled.
- Automated frontend tests check route isolation, permissions, QR parsing/scanning, validation, signed transfer success/failure behavior, Mainnet read-only lookup, internationalization and OAuth request construction.
- **Owner-verified (not independently reproduced by CI):** Google login succeeded in the live site, as confirmed by the project owner on December 9, 2026.
- **Not yet verified end-to-end:** multi-device persistence and visual QA of the six card themes with real signed-in accounts, live QR capture/download/share across real iOS/Android devices, one-step QR invoice and settlement with two funded Testnet wallets, one-time virtual-card issuance by a real account, sharing its QR with another real user, signed Testnet card payment, first-time Friendbot funding from an authenticated browser, signed funded-wallet transaction, receipts between two registered users, account persistence after sign-in, and cross-account isolation with live identities. Do not claim those tests passed without evidence.

**Team handoff and outstanding work:** [docs/HANDOFF_EQUIPO.md](./docs/HANDOFF_EQUIPO.md). Security considerations: [docs/SECURITY.md](./docs/SECURITY.md). Public workspace scope: [docs/TESTNET-DEMO.md](./docs/TESTNET-DEMO.md). Hackathon material: [docs/HACKATHON.md](./docs/HACKATHON.md).

## License and branding

See [LICENSE-NOTICE.txt](./LICENSE-NOTICE.txt). The original AYNQORA logomark is an owned project asset; no independent redistribution rights are granted.

### AYNQORA Business

The Commerce workspace (`#/app/business` or guest `#/explore/business`) now includes an editable business name/description, a quick XLM Testnet charge form, a unique SEP-7 QR, bounded automatic checking while the newly created QR remains open (two minutes, then manual verification), reconciled XLM totals and average, seven-day confirmed revenue, searchable/filtered request history and spreadsheet-safe CSV export. The dashboard uses existing requests (up to 200 recent authenticated records); guest data remains local. Confirmed counts require a stored paid status and transaction hash; the totals never include pending requests or mix assets. This is not a complete accounting ledger or real-money POS. No new database tables or permissions are required.

Business is a distinct workspace reached from the bottom of the personal navigation. First use requires a name, category and separate active Testnet public wallet; description is optional. The address is fixed after setup. New invoices explicitly store `workspace=business`; pre-existing unclassified invoices are preserved as `personal`. Personal and merchant history and CSV reports are fetched separately, with per-owner RLS and business wallet restrictions. The same sign-in account is retained; no private keys are collected.

### Recipient photo privacy

Signed-in payers can see the recipient's current photo after resolving an exact AYNQORA card ID (including its QR). Account owners must enable “Mostrar mi foto al recibir pagos” in their profile. The private storage bucket stays non-versioned; the authenticated `recipient-photo` Edge Function checks the exact card and destination, owner consent and a bounded rate counter. It returns only the image, card ID and reviewed public address, not the account UUID or email. Raw Stellar addresses do not identify AYNQORA profiles, and the photo does not prove wallet ownership. A failed or absent photo never blocks a transfer.

### My profile

Authenticated users manage their photo, optional public display name, photo-sharing preference, private sign-in email and card ID at `#/app/profile`. Financial overview no longer contains personal settings or the sign-in email. A nonempty name is shared only after exact card/address lookup by an authenticated payer; clearing it hides it. It is never inferred from email or account metadata. Existing avatar privacy and storage limits remain unchanged.

### Terms and quieter interface

The public `#/terms` document consolidates recurring Testnet, non-custodial wallet, virtual card, guest data, privacy, QR and payment limitations in four languages. Links are available from the navigation, landing footer and authentication screens. Routine status banners were removed from the dashboard and tools; network identification, errors, pending/confirmed transfer states, irreversible card issuance confirmation and profile-sharing consent remain. The terms are a product-specific draft for this test prototype, not a legally reviewed commercial agreement.

### Smart QR / BOB pilot

Open `#/app/scan` (or `#/explore/scan`). Existing AYNQORA and SEP-7 routes are unchanged. EMV merchant-presented QR codes with a valid CRC, recognized currency and amount can populate the quote form; dynamic-amount QR codes require manual entry. Unsupported or proprietary QR formats are not treated as verified bank instructions; never open URLs embedded in unknown codes. The sample QR is synthetic, contains no usable bank account, and quotes 50 BOB. The initial API `GET /api/smart-quote?currency=BOB&amount=50&direction=pay&mode=sandbox` returns an illustrative quote at **2 BOB/XLM**, not a real FX rate. Direction `buy` estimates XLM received for a BOB amount. Mode `reference` queries Coinbase's public XLM exchange rates and returns a BOB reference only if available; errors never fall back silently. All quotes exclude provider fees and have settlementEnabled=false. No bank payment, crypto purchase, or real settlement occurs. Only BOB quoting is enabled. Other currency codes are recognized for future adapters. EMV is not assumed to be the native QR BCB format. Official QR BCB/Pago Simple samples and provider credentials are needed to validate and integrate actual banking interoperability. References: https://www.bcb.gob.bo/?q=node%2F232777 ; https://www.bnb.com.bo/PortalBNB/Api/Sandbox ; https://openhub.redenlace.com.bo/es/products/apis-de-cobro-mediante-qr/cobro-por-qr-simple ; https://docs.cdp.coinbase.com/coinbase-app/track-apis/exchange-rates .
