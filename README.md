# AYNQORA

**Secure, noncustodial payments and QR requests on Stellar.**

![AYNQORA original logomark](./assets/aynqora-original-mark.png)

**Live:** https://aynqora.vercel.app  
**Source:** https://github.com/nixorgx/AYNQORA  
**Release:** v0.6 — Stellar Testnet payments and first-time account activation via Friendbot; Mainnet account inspection is read-only.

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
| Send XLM | `#/app/send` | Stellar **Testnet** only; Varial signs on user device; network success required |
| Payment request + QR | `#/app/requests` | SEP-7/Testnet invoices, PostgreSQL owner-scoped storage |
| Scan QR | `#/app/scan` | Camera, QR image import or SEP-7 link; local image processing and transaction review |
| Transactions | `#/app/transactions` | Verified, public Stellar Testnet ledger history |
| Business | `#/app/business` | Merchant identity and transaction reconciliation records |
| Explore without signing in | `#/explore/overview` | Public Testnet tools; account/address/invoice preferences remain in current browser only |
| Inspect an active Mainnet account | `#/app/wallet` or `#/explore/wallet` | **Read-only:** actual Mainnet account data from public Horizon, no signing or sending |

A watch-only address is not proof of its owner's identity; authenticated payment requests and Friendbot funding require a wallet verified by signing a SEP-53 challenge (**Verificar propiedad** in `#/app/wallet`). The blockchain is the source of truth for confirmed transfers. Privately stored requests are verified through the Supabase Edge Function before marked paid.

**Network clarification:** Transfers supported by the current release use Stellar Testnet, whose assets have **no monetary value**. Friendbot is a one-time activation faucet for **new** accounts on Testnet; it does not top up existing accounts or provide money. Actual Mainnet funds can be **viewed**, not transferred. This release does not provide fiat deposits/withdrawals, bank QR integration, custody, card processing or Mainnet settlement. Do not mistake the public exploration workspace for an authenticated bank account.

## Architecture

| Layer | Implementation |
| --- | --- |
| Frontend | ES modules, modern CSS, accessible drawer and responsive layouts |
| Identity | Supabase Auth: email/password; Google OAuth code with provider configuration pending |
| Database | Supabase Free project `miekgftdsorknihtrnoa`; 7 PostgreSQL tables, explicit RLS and grants |
| Confirmation API | `verify-payment` Edge Function (JWT authenticated), validates Testnet tx, memo, amount, destination, network and ledger status |
| Wallet | Varial (former Freighter); user reviews/signs without disclosing secret key |
| Blockchain | Stellar Testnet Horizon; Mainnet Horizon only for read-only lookup |
| QR | SEP-7; QR generator; native BarcodeDetector or jsQR with local canvas fallback |
| Hosting | Vercel, GitHub `main` production deployments |
| Testnet activation API | Vercel Function `POST /api/fund-testnet`; only for authenticated users and wallets whose ownership was verified; checks Horizon before calling official Friendbot |
| Wallet ownership API | Vercel Functions `POST /api/wallet-challenge` and `POST /api/verify-wallet`; SEP-53 signed challenge (single use, 5 min) sets `ayn_wallets.verified_at` server-side. See [docs/SECURITY.md](./docs/SECURITY.md) |

The browser uses only public `SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY`. The wallet ownership functions additionally need `SUPABASE_SERVICE_ROLE_KEY` (server-only, set exclusively in Vercel → Settings → Environment Variables, never in `.env.local` for the frontend build) and `AYNQORA_APP_DOMAIN` (e.g. `aynqora.vercel.app`), which pins the domain inside ownership challenges and is mandatory when `VERCEL_ENV=production` (the ownership endpoints answer 503 without it). Never commit the service-role key, database credentials, wallet secret keys or recovery phrases. Google OAuth Client Secret belongs only in Supabase dashboard, never in the website.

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

- Supabase owner-scope migration was applied to project `miekgftdsorknihtrnoa` and all seven tables have RLS enabled.
- `verify-payment` Edge Function is deployed with JWT checking; confirm-only RPC is restricted to `service_role`.
- The Vercel project `aynqora` builds with a Supabase URL and browser-safe publishable key; secrets are never bundled.
- Automated frontend tests check route isolation, permissions, QR parsing/scanning, validation, signed transfer success/failure behavior, Mainnet read-only lookup, internationalization and OAuth request construction.
- **Owner-verified (not independently reproduced by CI):** Google login succeeded in the live site, as confirmed by the project owner on December 9, 2026.
- **Not yet verified end-to-end:** first-time Friendbot funding from an authenticated production browser, signed funded-wallet transaction in a browser, receipts between two registered users, account persistence after sign-in, and cross-account isolation with live identities. Do not claim those tests passed without evidence.

**Team handoff and outstanding work:** [docs/HANDOFF_EQUIPO.md](./docs/HANDOFF_EQUIPO.md). Security considerations: [docs/SECURITY.md](./docs/SECURITY.md). Public workspace scope: [docs/TESTNET-DEMO.md](./docs/TESTNET-DEMO.md). Hackathon material: [docs/HACKATHON.md](./docs/HACKATHON.md).

## License and branding

See [LICENSE-NOTICE.txt](./LICENSE-NOTICE.txt). The original AYNQORA logomark is an owned project asset; no independent redistribution rights are granted.
