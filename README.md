# AYNQORA — Payments without borders (Stellar Testnet)

![Original AYNQORA interlocking ribbons logo](./assets/aynqora-original-mark.png)

**AYNQORA v0.4** is an open-source hackathon MVP for merchant payment requests and noncustodial transfers using **Stellar Testnet**. It gives LATAM small businesses a simple way to request a payment, share a SEP-7 QR, authorize a signed transfer and verify an actual on-chain receipt.

**Status:** A public no-account Testnet workspace and unit/integration tests are available. The Supabase migration, Edge Function, live user sign-up, wallet signing and on-chain end-to-end demo are **not yet deployed or verified**. Do not use with actual funds.

## Public and private experiences

- Public landing `#/`: explains the product, payments, transparency, Stellar and how to start.
- Public Testnet workspace `#/demo/overview`: opens immediately **without Supabase or an account**. Can inspect public balances/history, create SEP-7 XLM payment requests and QR, prepare noncustodial transfers and check a payment hash directly against Stellar Horizon. Address, requests and merchant details persist only in the local browser and are not trustworthy accounting records. See [`docs/TESTNET-DEMO.md`](./docs/TESTNET-DEMO.md).
- Authentication `#/register`, `#/login`, `#/forgot`, `#/reset`: Supabase email/password and recovery, with server-verified identity.
- Private workspace `#/app/overview`: real Testnet balances, live payment history and request summary; all routes require sign-in.
- Receive `#/app/requests`: SEP-7 requests and QR codes; invoice metadata is stored in PostgreSQL with RLS, not in localStorage.
- Send `#/app/send`: build and review an XLM Testnet transfer, sign noncustodially through Varial/Freighter, submit to Horizon and show the on-chain hash on success.
- Scan `#/app/scan`: camera QR, local image QR or pasted SEP-7 URI; validates Testnet and requires user review before signing.
- Wallet `#/app/wallet`: watch-only public account or Varial connection, assets and payment history.
- Business `#/app/business`: merchant profile and confirmed collection summary.
- All navigation is in a keyboard-accessible hamburger drawer; the original logo and **Sora + Inter** typography are preserved.

## Architecture

| Layer | Technology | Responsibility |
| --- | --- | --- |
| Web | Vanilla JS modules, CSS, native DOM | Landing and private workspace |
| Hosting | Vercel static build | Public URL and preview deployments |
| Identity | Supabase Auth | Verified users and session lifecycle |
| Database | Dedicated Supabase PostgreSQL + RLS | Wallet watchlist, merchant data, invoices, notifications and audit events |
| Verification API | Supabase Edge Function | Server verifies successful Horizon tx, memo, amount, asset, recipient, expiry |
| Blockchain | Stellar Testnet/Horizon | Ledger, balances, payment transactions |
| Signing | Varial (Freighter) extension | User signs and approves, keys never touch AYNQORA |
| QR | SEP-7 | Interoperable Testnet payment request |

We deliberately did **not** add a general-purpose backend or contract just for complexity. Mainnet, bank transfers, exchange, remittances requiring fiat integrations, escrow, Soroban and sponsor APIs are outside this release.

## Run locally

Prerequisite: Node.js 22+. No npm runtime packages are required; the build uses Node.js and the frontend references **pinned** third-party browser CDN scripts. You need a browser with internet access to reach the auth SDK, QR generator, wallet adapter and Stellar SDK.

```bash
cp .env.example .env.local
# Configure only the dedicated project's public URL and publishable key.
npm run dev
```

Open `http://127.0.0.1:5173` (not a `file://` URL).

```bash
npm run check
npm test
npm run build
```

Vercel deployment reads `vercel.json` and builds to `dist/`. The public landing **and demo workspace** work without Supabase. **Email registration/login and all private account views remain locked** until `SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY` point to a dedicated project. The demo is not an account, does not bypass RLS, and makes no promises of private or cross-device storage.

## Supabase setup (pending project cost authorization)

**Never attach AYNQORA to Nova Bella's database.** Before creating the new project, review its price. The current available organization returned an estimate of **USD 10 / month**; no project was created.

Once a dedicated project is approved:

1. Create the project (`aynqora`) in the approved organization and region.
2. Apply `supabase/migrations/20261210013000_aynqora_core.sql` **only to that project** after reviewing the migration. Enable RLS and run Supabase security advisors.
3. Deploy `supabase/functions/verify-payment/index.ts`, with **JWT verification enabled** and the platform-provided service role key available only in the Edge Function.
4. In Authentication enable email/password and email verification. Allowlist production and development callback URLs in Supabase Auth configuration.
5. Set **only** `SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY` in Vercel environments. Never expose service role credentials, database passwords, mnemonic phrases or wallet keys.
6. Sign up and test a unique user, try cross-user access, create an invoice, send Testnet assets from a funded Varial wallet, and verify the on-chain proof.

`SUPABASE_SERVICE_ROLE_KEY` is read only by the Supabase Edge Function and is never needed in the Vercel browser frontend.

## Evidence and safety

- All displayed balances and movements are fetched from Horizon Testnet; no fake financial data.
- Payment success requires a confirmed Testnet transaction, not a QR scan or button press.
- Watch-only addresses are not proof of wallet ownership.
- Server-side `paid` transition is protected by privileged-only RPC and a unique transaction-hash constraint.
- The web app never holds or requests seed phrases or secret keys.
- The dedicated backend and real-wallet flow are **pending**, not passed off as complete.

For public access without paid services see [`docs/TESTNET-DEMO.md`](./docs/TESTNET-DEMO.md). For a technical threat model see [`docs/SECURITY.md`](./docs/SECURITY.md). For hackathon evidence and presentation steps see [`docs/HACKATHON.md`](./docs/HACKATHON.md).

## License

Project artifacts remain under the repository's existing notice. Original brand mark is an AYNQORA project asset; no permission to redistribute as a separate logo is implied.
