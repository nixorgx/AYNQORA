<p align="center">
  <img src="./assets/aynqora-original-mark.png" alt="AYNQORA logo" width="112">
</p>

<h1 align="center">AYNQORA</h1>

<p align="center"><strong>Wallet-native payments and escrow for Latin American merchants.</strong></p>

<p align="center">
  <a href="https://aynqora.vercel.app">Live application</a> ·
  <a href="https://aynqora.vercel.app/#/explore/overview">Explore the demo</a> ·
  <a href="https://aynqora.vercel.app/#/escrow/3c8145f7-0f11-4968-971a-e03fe7a60235">Verified Testnet escrow</a> ·
  <a href="https://github.com/nixorgx/AYNQORA/actions/runs/50652218468">Test results</a>
</p>

**Build Your Bridge 2026** · Payments & Remittances · Release 0.9.0 · Stellar Testnet  
**Submission snapshot:** December 20, 2026 · application commit [`473e499`](https://github.com/nixorgx/AYNQORA/commit/473e499e87f28abcdc5aa36a9ae82f6dbd6b8ebf)

> AYNQORA is a working, non-custodial payment prototype. All supported transfers and escrow settlements use Stellar Testnet assets, which have no monetary value. Mainnet is read-only. This is not a bank, card issuer, fiat on/off-ramp, or production-ready financial service.

## Overview

Small merchants, freelancers and independent professionals need a simple way to request payments, identify which customer paid, and reduce uncertainty when an order requires delivery before settlement. Wallet addresses and transaction hashes alone do not provide a familiar checkout or merchant reconciliation experience.

AYNQORA brings these workflows together in a multilingual web application. Users keep control of their own Stellar wallets, merchants share payment requests or QR codes, and the application checks the ledger before treating payments as confirmed. For service-based transactions, Trustless Work escrow provides a separate on-chain deposit and release workflow.

**En español:** AYNQORA facilita los cobros por QR o enlace, la conciliación de pagos y los cobros con garantía mediante Stellar. Está orientado a comercios y profesionales de Latinoamérica, con espacios Personal y Business separados y sin custodia de claves privadas.

## What you can do

| Feature | Current implementation |
| --- | --- |
| Wallet and payments | Connect a Stellar wallet, verify ownership, inspect balances, send or receive supported Testnet assets (XLM and Circle test USDC). |
| Quick charge | Enter an amount, select an asset or supported display currency, generate a QR and check payment confirmation. |
| Invoices and requests | Create a request with an amount and concept; share the link or QR; reconcile it against Stellar. |
| Business | Separate merchant identity and verified Testnet wallet; requests, confirmed-payment totals, recent revenue, filters and CSV export. |
| Escrow | Trustless Work single-release USDC escrow: deployment, funding, delivery workflow, approval/release and dispute initiation. |
| Pricing | Enter prices in [USD, BOB, CLP, CNY or KRW](#pricing-currencies-and-payment-assets). Reflector provides USD prices for XLM and test USDC. |
| Smart QR | Scan AYNQORA, SEP-7 and supported EMV QR formats; preview BOB reference or sandbox conversions. No bank settlement. |
| Virtual payment card | A public AYNQORA payment ID and QR linked to a verified Testnet address; six selectable card designs. Not a debit/credit card. |
| User experience | Responsive Personal and Business workspaces, Google/email sign-in, profile settings and four languages (ES, EN, PT, FR). |
| Guest exploration | Inspect the public demo and explore Testnet tools without creating an account; guest data stays in the browser. |

## Demo for judges

No special access to the production dashboard or private credentials is required to start exploring.

1. Open the [live app](https://aynqora.vercel.app) or [guest workspace](https://aynqora.vercel.app/#/explore/overview).
2. Open [quick charge](https://aynqora.vercel.app/#/explore/charge) and connect a suitable Testnet address. Choose USDC to receive, select CLP for price entry, enter `5000` and review the USDC quote before generating the QR.
3. Inspect the [released escrow example](https://aynqora.vercel.app/#/escrow/3c8145f7-0f11-4968-971a-e03fe7a60235). This is the recorded public Testnet demonstration, not a simulated success screen.
4. To reproduce the authenticated merchant experience, register/sign in and use two distinct, funded Testnet wallets: one merchant and one payer. Verify each relevant wallet before signing. Use the Business workspace for commercial collections.

### Supported routes

| View | Route |
| --- | --- |
| Landing | `#/` |
| Register / sign in | `#/register`, `#/login` |
| Guest / authenticated overview | `#/explore/overview`, `#/app/overview` |
| Wallet | `#/app/wallet` |
| Quick charge and requests | `#/app/charge`, `#/app/requests` |
| Send / receive | `#/app/send`, `#/app/receive` |
| Smart QR | `#/app/scan` |
| Transaction history | `#/app/transactions` |
| Virtual card | `#/app/card` |
| Business | `#/app/business` |
| My profile | `#/app/profile` |
| Terms | `#/terms` |

The guest equivalents of supported financial tools are available under `#/explore/`. Escrow requires authentication and a verified Testnet wallet.

## On-chain evidence: Trustless Work escrow

On December 20, 2026, the project exercised a 1 USDC Testnet escrow through actual deployment, deposit and release. The contract and transaction hashes below are publicly verifiable Testnet identifiers.

**Contract:** [`CDPOB4CPYCJWUZEZC7PDS22EKBBOL5DNY5BPWKE7EHDWTK5FTBUOXDVG`](https://stellar.expert/explorer/testnet/contract/CDPOB4CPYCJWUZEZC7PDS22EKBBOL5DNY5BPWKE7EHDWTK5FTBUOXDVG)

| Operation | Ledger | Transaction |
| --- | ---: | --- |
| Deploy escrow | 6,351,708 | [`b8aae225fe83e23fcdd02e21c000a09b4af0093733fcbe65cea713a0f812aa7e`](https://stellar.expert/explorer/testnet/tx/b8aae225fe83e23fcdd02e21c000a09b4af0093733fcbe65cea713a0f812aa7e) |
| Deposit 1 USDC | 6,351,711 | [`a080079ec5d751f4643a764ad236ba864e3cdf00b1e657693ad236847d2255e7`](https://stellar.expert/explorer/testnet/tx/a080079ec5d751f4643a764ad236ba864e3cdf00b1e657693ad236847d2255e7) |
| Approve and release | 6,351,810 | [`ed4731245988b1397ab70b439dad599f399c260558363aad4dd59f3d1c4812a4`](https://stellar.expert/explorer/testnet/tx/ed4731245988b1397ab70b439dad599f399c260558363aad4dd59f3d1c4812a4) |

The settlement reconciliation recorded **0.997 USDC to the merchant** and **0.003 USDC to the Trustless Work protocol** (0.3%); the configured AYNQORA platform fee was 0%. The application stored the final status `released`, the on-chain snapshot recorded `released: true`, and the contract balance was zero. The production record and ledger references were rechecked while preparing this README.

**Evidence boundary:** deployment, funding and release are evidenced by the above transaction hashes and synchronized states. The records inspected do not establish a separate confirmed delivery-marking transaction; the stored snapshot reports a pending milestone, despite the released contract and zero balance. The delivery-marking step is therefore not independently validated by this example. The demo does not establish the dispute resolution or refund path, Mainnet settlement, or a security audit. Testnet data may become unavailable after a network reset.

- [Released example in AYNQORA](https://aynqora.vercel.app/#/escrow/3c8145f7-0f11-4968-971a-e03fe7a60235)
- [Live escrow configuration health](https://aynqora.vercel.app/api/escrow-health)
- [Release ABI correction and validation](https://github.com/nixorgx/AYNQORA/pull/11)

### How the escrow workflow works

`Create request → deploy escrow → fund → mark delivery → approve and release`

1. The verified merchant creates a guaranteed request in USDC on Testnet.
2. The payer opens its unique link and checks the merchant, asset, amount, network and contract.
3. The payer signs the deployment and funding transactions separately in the connected wallet.
4. The merchant marks delivery. The payer should review the actual service or goods and wait for the delivery status before approving.
5. The payer approves release. The application synchronizes the contract state and records the settlement.
6. Either party can initiate a dispute; resolution currently requires the dedicated resolver outside the application.

| Trustless Work role | Responsibility |
| --- | --- |
| Service provider / receiver | Merchant receiving the payment |
| Approver / release signer | Customer authorizing release |
| Dispute resolver | Dedicated resolver, separate from the parties |
| Platform / admin | Distinct configured public Testnet addresses |

AYNQORA never asks for seed phrases or private keys. The server checks the returned XDR against the expected action, contract, signer, arguments, authorization, allowed fee recipient and transaction bounds before wallet signing and again before submission. If validation fails, the request is blocked; never sign an unexpected transaction.

## Stellar ecosystem integrations

| Integration | Purpose |
| --- | --- |
| [Stellar](https://developers.stellar.org/) — Horizon and SDK | Account data, Testnet transaction building, submission, payment verification and ledger receipts. The SDK is pinned in the project. |
| SEP-7 | Standard payment requests encoded in payment links and QR codes. |
| SEP-53 | Signed challenge to prove ownership of the linked public address; ownership must be verified for sensitive operations. |
| Friendbot | Activation of eligible new Testnet accounts, after session and ownership checks. Not a source of real money. |
| [Soroban](https://developers.stellar.org/docs/build/smart-contracts) | Smart-contract reads, escrow transaction validation and synchronization via RPC. |
| [Trustless Work](https://www.trustlesswork.com/) | API v2 beta single-release escrow, using USDC on Stellar Testnet. |
| [Reflector](https://reflector.network/) | Read-only oracle price feed on Soroban for supported reference conversions. |
| Stellar Wallets Kit | Wallet selection, including Varial (formerly Freighter); the user authorizes transactions in the wallet. |
| Circle test USDC | Testnet stablecoin; the configured issuer and destination trustline are checked before use. |

### Pricing currencies and payment assets

In **Quick charge** and **direct payment requests**, choose **XLM** or **test USDC** as the asset to receive. Enter the amount in that asset or use one of the five currencies below. AYNQORA converts the price to the selected Stellar asset before generating the payment request.

| Price entry | Quick charge precision | USD reference used by the demo |
| --- | --- | --- |
| USD · US dollar | Up to 2 decimals | Base currency for the asset price |
| BOB · Bolivian boliviano | Up to 2 decimals | 6.96 BOB per USD by default, configurable via `USD_BOB_RATE` |
| CLP · Chilean peso | Whole pesos | 1,012.70 CLP per USD |
| CNY · Chinese yuan | Up to 2 decimals | 6.7038 CNY per USD |
| KRW · South Korean won | Whole won | 1,345.05 KRW per USD |

**Example.** A shop can enter **5,000 CLP** and choose **USDC**. The QR requests the quoted amount in test USDC. The same workflow accepts **25.50 CNY** or **10,000 KRW**. Both charge forms require whole amounts for CLP and KRW.

Reflector supplies the asset price in USD on Stellar Testnet, as shown in the [browser check](https://github.com/nixorgx/AYNQORA/actions/runs/50643855352). AYNQORA rejects stale or unavailable prices. The [local currency references](src/pricing.js) are fixed demo values. The CLP reference comes from Banco Central de Chile and the CNY and KRW references come from central bank data via Frankfurter, all dated December 18, 2026.

**Scope.** Escrow uses test USDC only. Smart QR separately previews BOB/XLM quotes. Neither flow transfers fiat or settles through a bank.

**Track:** general Build Your Bridge — Payments & Remittances. The Fystack/Gaian sponsored track is not claimed.

## Architecture

```mermaid
flowchart LR
    C[Customer wallet] <-->|Review and sign| A[AYNQORA web app]
    M[Merchant wallet] <-->|Review and sign| A
    A -->|Session and owner-scoped data| S[Supabase Auth and PostgreSQL]
    A -->|Authenticated requests| V[Vercel Functions]
    S -->|Payment verification| H[Stellar Horizon]
    V -->|Escrow XDR and actions| T[Trustless Work API]
    V -->|Validate and synchronize| R[Soroban RPC]
    A -->|Balances and receipts| H
    A -->|Read-only price calls| R
    R --> F[Reflector oracle]
    R --> E[Trustless Work Testnet contract]
    T --> E
```

| Layer | Technology |
| --- | --- |
| Frontend | HTML, CSS and native ES modules; responsive layout and localized interface |
| Wallet integration | Stellar SDK and Stellar Wallets Kit |
| Identity and persistence | Supabase Auth, Google OAuth, PostgreSQL, row-level security |
| Backend | Vercel Functions; Supabase Edge Functions for payment verification and controlled operations |
| Network | Stellar Testnet Horizon and Soroban RPC; Mainnet Horizon for account lookup only |
| Deployment | Vercel, connected to GitHub `main` |
| Quality assurance | Node.js test runner, Playwright and GitHub Actions |

### Security model

- Non-custodial: users retain signing authority in their wallets; AYNQORA does not store wallet secrets.
- Verified ownership: one-time, domain-bound SEP-53 challenges with server-side verification.
- Ledger confirmation: payment destination, asset/issuer, amount, memo, network and success are checked rather than trusting the browser's displayed status.
- Escrow: the server accepts only configured contract/factory targets and validated transaction intents. The contract state and balances are synchronized from the network.
- User isolation: private records are scoped to their owner by Supabase RLS; Personal and Business are kept separate.
- API credentials are server-side only. Never put service-role keys, Trustless Work secrets, Google OAuth secrets, private keys or recovery phrases into frontend files, GitHub, screenshots or demo recordings.

See [security notes](docs/SECURITY.md) for the implementation and limitations.

## Running locally

### Prerequisites

- Node.js 22.x and npm.
- A separate development Supabase project and its browser-safe publishable key for authenticated flows; public guest exploration does not require production secrets.
- A Stellar Testnet-compatible wallet for signed payment flows.
- Internet access to load pinned browser libraries and public Testnet services.

```bash
git clone https://github.com/nixorgx/AYNQORA.git
cd AYNQORA
npm ci
cp .env.example .env.local
# Set SUPABASE_URL and SUPABASE_PUBLISHABLE_KEY for your development project.
npm run dev
```

On PowerShell, replace the copy command with:

```powershell
if (!(Test-Path .env.local)) { Copy-Item .env.example .env.local }
```

Open **http://127.0.0.1:5173**. The local static server serves the frontend only and does not implement the hosted Vercel wallet or escrow endpoints. Use an isolated Vercel Preview or a properly configured Vercel development environment for those flows. Configure the development database using the existing migrations under `supabase/migrations/` and the relevant Edge Functions under `supabase/functions/`. Do not apply migrations to production for a local demo.

### Configuration

Use [.env.example](.env.example) as the source of available environment variables.

| Setting | Scope / purpose |
| --- | --- |
| `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY` | Browser-safe development project configuration |
| `WALLETCONNECT_PROJECT_ID` | Optional public wallet-connect integration |
| `REFLECTOR_CONTRACT`, `USD_BOB_RATE`, `USDC_ISSUER` | Optional public overrides for pricing and Testnet asset configuration |
| `SUPABASE_SERVICE_ROLE_KEY` | **Server only**; privileged backend operations |
| `AYNQORA_APP_DOMAIN` | Server-side wallet challenge domain; required for production |
| `TRUSTLESS_WORK_API_KEY`, `TRUSTLESS_WORK_API_URL` | Escrow API key (secret) and approved Testnet endpoint |
| `AYNQORA_ESCROW_PLATFORM_ADDRESS`, `AYNQORA_ESCROW_ADMIN_ADDRESS`, `AYNQORA_ESCROW_RESOLVER_ADDRESS` | Three distinct public Stellar Testnet role addresses |
| `AYNQORA_ESCROW_FACTORY_CONTRACTS`, `AYNQORA_ESCROW_WASM_HASHES` | Verified Testnet factory allowlist and optional enforced WASM hash allowlist |

Configure credentials in the appropriate service dashboards and use separate environment settings for Preview and Production. Do not download production secrets for local testing. If escrow configuration is absent or invalid, its API fails closed. Check the [health endpoint](https://aynqora.vercel.app/api/escrow-health).

For Google sign-in, configure your own OAuth client and Supabase redirect allowlist following [docs/GOOGLE_OAUTH.md](docs/GOOGLE_OAUTH.md).

### Tests

```bash
npm run check
npm test
npm run build
npx playwright install chromium
npm run test:e2e
```

Optional live read-only Reflector check:

```bash
node scripts/check-reflector.mjs
```

### Verification record

| Check | Result |
| --- | --- |
| Syntax and build | Passed |
| Node tests | 535 passed |
| Playwright | 53 passed |
| Visual comparison | 372 fixture-based observations; eight screen sizes in Spanish, targeted checks in English, Portuguese and French |
| Production deployment | READY on Vercel for application commit `473e499` |
| Escrow health | HTTP 200, one verified factory, WASM check enabled |
| Testnet settlement | Deployment, deposit and release recorded; evidence above |

Source: [final design CI](https://github.com/nixorgx/AYNQORA/actions/runs/50652218468), [visual audit](https://github.com/nixorgx/AYNQORA/actions/runs/50652243318), and [final design PR](https://github.com/nixorgx/AYNQORA/pull/15). The 588 automated cases are not 588 live on-chain payments; browser tests use controlled data and fixtures. The ledger evidence is tracked separately.

## Product direction and next milestones

AYNQORA's objective is to make wallet-native payments and order settlement more approachable for small businesses, particularly in Latin America. The proposed business model is merchant tools and optional paid services after further validation, not revenue already earned.

The current prototype deliberately has a narrower scope than that long-term vision:

- Testnet transfers/escrow only; no Mainnet sending, real-money settlement, bank QR payment, card-network processing or fiat on/off-ramp.
- Smart QR supports recognized and validated formats; the BOB pilot is quote-only, and illustrative sandbox rates are not live exchange rates. Other currencies are not established settlement integrations.
- Escrow currently supports a single milestone; there is no in-app dispute resolution or refund workflow. The demonstrated release does not prove every escrow path.
- The virtual card is a public payment alias, not a bank-issued card or access credential. Its ID and destination remain immutable; changing its design does not change the linked wallet.
- Multi-device, real-wallet, mobile scanning, live account isolation and broader signed transaction workflows require further end-to-end evidence. An automated test suite is not a substitute for independent financial security review.
- Before any real-funds launch: independent security review, operational monitoring, dispute/refund workflows, compliance assessment and validation with actual merchants.

## Project documentation

- [Security and trust boundaries](docs/SECURITY.md)
- [Trustless Work integration notes](docs/TRUSTLESS_WORK_PLAN.md)
- [Testnet demo and scope](docs/TESTNET-DEMO.md)
- [Team handoff](docs/HANDOFF_EQUIPO.md)
- [Hackathon planning notes](docs/HACKATHON.md)
- [Official Build Your Bridge event](https://www.risein.com/programs/build-your-bridge-hackathon)

Planning and handoff documents may describe earlier development snapshots; this README's dated evidence is the submission reference.

## Team and ownership

AYNQORA is developed by the project team for Build Your Bridge 2026. See the [GitHub contributors](https://github.com/nixorgx/AYNQORA/graphs/contributors) for repository contribution history.

See [LICENSE-NOTICE.txt](LICENSE-NOTICE.txt) for licensing and branding. The original AYNQORA logo and identity are project assets; the public repository does not itself grant independent redistribution rights.
