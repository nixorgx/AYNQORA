# AYNQORA

**Cobros por enlace o QR y conciliación sobre Stellar Testnet para comercios y profesionales de Latinoamérica.** El comercio verifica cada pago contra la red. Para encargos, un contrato de garantía permite separar el depósito de la aceptación de la entrega. Cada parte conserva su billetera.

## Demostración y evidencia · Build Your Bridge 2026

- [Aplicación pública](https://aynqora.vercel.app) y [diagnóstico de garantía](https://aynqora.vercel.app/api/escrow-health). Production sirve la web. Todos los pagos de la demo utilizan activos de Testnet sin valor económico.
- [Pruebas de la corrección Business](https://github.com/nixorgx/AYNQORA/actions/runs/50643855351) en `3f68e90`. Pasaron 534 casos Node y 52 Playwright. Los escenarios de garantía usan dobles de prueba. [Fallo reproducido antes del cambio](https://github.com/nixorgx/AYNQORA/actions/runs/50643637348).
- [Lectura real de Reflector y formulario en producción](https://github.com/nixorgx/AYNQORA/actions/runs/50643855352). El navegador consultó Soroban Testnet sin enviar transacciones. La equivalencia en BOB combina el precio XLM/USD con una referencia manual. No existe liquidación bancaria.
- La lectura de la factory y la prueba de interfaz no prueban un depósito. Para declarar la garantía completada se necesitan el ID del contrato, hashes de las operaciones confirmadas y saldos conciliados. No hay evidencia de un ciclo firmado completo en esta revisión.

### Recorrido de dos minutos

1. En dos perfiles con usuarios distintos, conecta las billeteras Testnet del comercio y del cliente. Verifica la comercial desde Business mediante SEP-53. Nunca uses los roles de plataforma, administración o arbitraje para pagar. Para USDC ambos necesitan una línea del emisor de Testnet y el cliente necesita saldo.
2. En Cobrar crea una solicitud por 1 XLM y comparte el QR. Antes de autorizarla, el cliente comprueba destino, red, importe y memo. El comercio verifica el comprobante en Horizon y vuelve a abrir el historial.
3. En Business crea un encargo de 1 USDC de prueba. Abre su enlace en el perfil del cliente. Revisa y firma por separado despliegue y depósito. Comprueba el contrato y espera a que el saldo esté retenido. El comercio marca la entrega. Espera a `delivered` y revisa el trabajo antes de aprobar, aunque la aplicación permita confirmar antes.
4. El cliente libera el importe. Contrasta el abono al comercio, el saldo final del contrato, las comisiones de red y ambas sesiones tras recargar. Si algo tarda, consulta el hash y sincroniza antes de reintentar. Una disputa suspende la liberación ordinaria y requiere arbitraje manual.

### Configuración del servidor

Vercel Production usa `AYNQORA_ESCROW_PLATFORM_ADDRESS`, `AYNQORA_ESCROW_ADMIN_ADDRESS` y `AYNQORA_ESCROW_RESOLVER_ADDRESS` para roles separados, `AYNQORA_ESCROW_FACTORY_CONTRACTS` y `AYNQORA_ESCROW_WASM_HASHES` para verificar el contrato. `TRUSTLESS_WORK_API_KEY` y `SUPABASE_SERVICE_ROLE_KEY` son secretos exclusivos del servidor. Consulta la configuración pública y la arquitectura más abajo. No descargues secretos de producción para pruebas.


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

A watch-only address is not proof of its owner's identity; authenticated payment requests and Friendbot funding require a wallet verified by signing a SEP-53 challenge (**Verificar propiedad** in `#/app/wallet`). The blockchain is the source of truth for confirmed transfers. Privately stored requests are verified through the Supabase Edge Function before marked paid.

Issuing a virtual card requires a wallet verified by the same SEP-53 proof (`ayn_wallets.verified_at`, enforced by the insert policy of `ayn_virtual_cards` in `20261211050000_card_requires_verified_wallet.sql`; the UI sends unverified users to **Verificar propiedad**), because the destination is immutable. Cards already issued to unverified wallets before that migration stay valid for payments; only new issuance is blocked. Database `user_id` is the primary key, so a signed-in user can issue only one card. The owner may update **only** the `theme` column; there are no privileges to update or delete the card ID, wallet address or other card attributes.

**Card clarification:** AYNQORA Card is a public payment identity, not a bank-issued debit/credit card, PAN or CVV. The identifier is a server-generated random alias, not encryption of a Stellar secret key. All six card designs are visual, chip-free representations of the same payment identity; they show neither fictitious card-account numbers nor CVVs or expiry dates. A card's QR opens a payment page; it cannot spend funds. An additional transfer PIN/secret code is not implemented; payments still require signing with a connected wallet.

**Network clarification:** Transfers supported by the current release use Stellar Testnet, whose assets have **no monetary value**. Friendbot is a one-time activation faucet for **new** accounts on Testnet; it does not top up existing accounts or provide money. Actual Mainnet funds can be **viewed**, not transferred. This release does not provide fiat deposits/withdrawals, bank QR integration, custody, card processing or Mainnet settlement. Do not mistake the public exploration workspace for an authenticated bank account.

## Try it in 2 minutes

1. Open **https://aynqora.vercel.app/#/explore/overview** (no account needed; data stays in your browser, Stellar Testnet only).
2. **Cobrar** (`#/explore/charge`): type an amount, generate the full-screen SEP-7 QR and wait for it to be detected on Horizon.
3. **Recibir QR** (`#/explore/receive`): a reusable payment QR with a unique reference.
4. Switch language (es / en / pt / fr) from the header.
5. **Cobro con garantía (escrow)** needs a signed-in account (Supabase) and a Testnet wallet, so it is not available in explore mode. See below.

## Trustless Work: "Cobro con garantía" (escrow)

A merchant creates a charge held in a **Trustless Work escrow** (API v2 beta, single-release, USDC on Testnet). The customer funds it and only releases it when the goods or service arrive.

**Flow:** `create (draft)` → payer opens `#/escrow/<id>` and **deploys + funds** (2 wallet signatures) → merchant marks **delivered** → payer **approves and releases** to the merchant. Either side can open a **dispute**, which freezes the funds.

| Role in Trustless Work | Who |
| --- | --- |
| serviceProvider / receiver | The merchant |
| approver / releaseSigner | The payer |
| disputeResolver | A dedicated resolver address (manual arbitration from the Trustless Work back office; there is no in-app resolve screen yet) |
| platform / admin | Distinct server-configured addresses (platform fee 0 %) |

**Protocol fee:** the deployed Testnet contract charges Trustless Work 0.3% at settlement (separate from the 0% AYNQORA platform fee). A read-only Soroban simulation of the 1 USDC test escrow showed 0.997 USDC to the merchant and 0.003 USDC to the established Testnet fee recipient. This is not yet a completed payout.

**Why it is trustworthy**
- AYNQORA never signs. Trustless Work returns an unsigned XDR; our server **inspects it** (a single `invokeHostFunction`, the expected contract, function, arguments, authorization tree, fee and time bounds) before the user's wallet is asked to sign, and again before submitting.
- The escrow status shown in the app is **derived from the chain** (Soroban RPC balance, Horizon funding transaction, contract flags), not trusted from the API or the client.
- Endpoints require the user's Supabase session; the payload sent to Trustless Work is built only from the database row and server configuration; row-level security and column grants stop clients from editing status, contract or payer fields.

**Honest status**
- The escrow API checks the exact owner and address in either verified personal Testnet wallets or verified Business profiles. A matching address under a different owner does not qualify. The two records stay separate. Real signing and settlement require independent verification.
- Testnet only. One milestone per escrow. No in-app dispute resolution, expiry or refund yet.
- Details: [docs/TRUSTLESS_WORK_PLAN.md](docs/TRUSTLESS_WORK_PLAN.md) and [docs/SECURITY.md](docs/SECURITY.md).

## Architecture

| Layer | Implementation |
| --- | --- |
| Frontend | ES modules, modern CSS, accessible drawer and responsive layouts |
| Identity | Supabase Auth: email/password; Google OAuth code with provider configuration pending |
| Database | Supabase Free project `miekgftdsorknihtrnoa`; 8 PostgreSQL tables, explicit RLS and grants |
| Confirmation API | `verify-payment` Edge Function (JWT authenticated), validates Testnet tx, memo, amount, destination, network and ledger status |
| Wallet | Stellar Wallets Kit selector: Varial (former Freighter), xBull, Albedo, LOBSTR and optional WalletConnect (mobile; needs public `WALLETCONNECT_PROJECT_ID`); user reviews/signs without disclosing secret key |
| Blockchain | Stellar Testnet Horizon; Mainnet Horizon only for read-only lookup |
| QR | SEP-7 and AYNQORA card/wallet payment links; auto-generated permanent receive QR; one-step invoices; native BarcodeDetector or jsQR |
| QR exports | PNG download using local canvas; native Web Share API for links with clipboard fallback. No new third-party services. |
| Public virtual-card resolver | `resolve_ayn_virtual_card(text)` is a narrowly scoped read-only RPC returning public card ID, Testnet address and network, without exposing the owner's user ID |
| Hosting | Vercel, GitHub `main` production deployments |
| Testnet activation API | Vercel Function `POST /api/fund-testnet`; only for authenticated users and wallets whose ownership was verified; checks Horizon before calling official Friendbot |
| Wallet ownership API | Vercel Functions `POST /api/wallet-challenge` and `POST /api/verify-wallet`; SEP-53 signed challenge (single use, 5 min) sets `ayn_wallets.verified_at` server-side. See [docs/SECURITY.md](./docs/SECURITY.md) |

## Stellar tools used

All usage is on **Stellar Testnet** unless stated otherwise; nothing here moves real funds.

| Tool | How AYNQORA uses it |
| --- | --- |
| Horizon (`horizon-testnet.stellar.org`) | Reads account balances and payments, loads accounts for transaction building, and submits signed Testnet transactions. Mainnet Horizon is used only for a read-only account lookup. |
| SEP-7 | Payment requests are shared as `web+stellar:pay` links and QR codes; the QR scanner parses them back and rejects wrong networks. |
| Friendbot | The `POST /api/fund-testnet` function calls the official Friendbot to activate **new** Testnet accounts, after checking the user session, wallet ownership and that the account does not exist yet. |
| `@stellar/stellar-sdk` | Pinned in-browser build (v16.4.1, loaded from esm.sh) to build transactions, encode and decode XDR, and call Soroban RPC. |
| Wallet: Varial (formerly Freighter) | The user reviews and signs transactions in the extension; the site never sees a secret key. Stellar Wallets Kit also offers xBull, Albedo, LOBSTR and WalletConnect (Albedo and xBull cannot sign messages, so they cannot prove wallet ownership). |
| Trustless Work (escrow API v2 beta) | "Cobro con garantía": deploy, fund, deliver, approve and release, dispute. The XDR it returns is inspected before signing; status is derived on-chain. See the section above. |
| Soroban RPC (`soroban-testnet.stellar.org`) + Reflector | Optional price conversion in the payment-request form. The browser **simulates** read-only `lastprice` and `decimals` calls on a Reflector oracle contract; nothing is signed or submitted. See below. |

### Reflector price conversion

[Reflector](https://reflector.network) is a price oracle deployed as Soroban contracts. The payment-request form can take an amount in USD or BOB and shows the equivalent in the request asset (XLM) before the request is created. The request is stored in the asset amount only, so the database and `verify-payment` are unchanged.

- **Contract:** the Testnet "External CEXs & DEXs" feed, `CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63`, from the Stellar Developer Docs list of [oracle providers](https://developers.stellar.org/docs/data/oracles/oracle-providers). The same page lists a fiat feed (`CCSSOHTBL3LEWUCBBEB5NJFC2OKFRC74OWEIJIZLRJBGAAU4VMU5NV4W`) and a Stellar DEX feed. On Soroban Testnet RPC the crypto feed answered `decimals()` = 14, `resolution()` = 300 s and `lastprice` for XLM and USDC, quoted in USD. Testnet contracts can change after a network reset; override the address with `REFLECTOR_CONTRACT` at build time (emitted as `window.AYNQORA_CONFIG.reflectorContract`). If the oracle address is wrong or the oracle does not answer, the USD/BOB options are disabled with a message and the amount must be entered directly in the asset.
- **Calls:** `lastprice(Asset::Other(Symbol))` returns `Option<{price: i128, timestamp: u64}>` and `decimals()` returns `u32`. The price is divided by `10^decimals`; AYNQORA keeps it as an integer and converts with BigInt arithmetic in 7-decimal units (round half up), never with floats.
- **Safeguards:** 8 s timeout, 30 s in-memory cache, and prices older than 15 minutes are refused.
- **BOB is not an oracle value.** The Reflector fiat feed has no BOB pair (checked on Testnet). BOB uses a manual reference constant, `USD_BOB_REFERENCE = 6.96` in `src/pricing.js` (Bolivia's official fixed rate). The market rate may differ; review it and override with `USD_BOB_RATE` at build time if needed. The form states that this rate does not come from the oracle.
- **Limitations:** Testnet prices only; oracle values are informational and the conversion is not a quote or a guarantee. Not yet verified in a real browser session against the production CSP.

The browser uses only public `SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY`. The wallet ownership functions additionally need `SUPABASE_SERVICE_ROLE_KEY` (server-only, set exclusively in Vercel → Settings → Environment Variables, never in `.env.local` for the frontend build) and `AYNQORA_APP_DOMAIN` (e.g. `aynqora.vercel.app`), which pins the domain inside ownership challenges and is mandatory when `VERCEL_ENV=production` (the ownership endpoints answer 503 without it). Never commit the service-role key, database credentials, wallet secret keys or recovery phrases. Google OAuth Client Secret belongs only in Supabase dashboard, never in the website.

### USDC on Testnet

Merchants can request and send Testnet USDC instead of volatile XLM.

- **Issuer:** `GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5`, listed as "Stellar Testnet" in Circle's [USDC contract addresses](https://developers.circle.com/stablecoins/usdc-contract-addresses) page (also confirmed to exist on Horizon Testnet). It is the constant `USDC_TESTNET_ISSUER` in `src/utils.js`. Test USDC can be obtained from the [Circle faucet](https://faucet.circle.com) (choose Stellar Testnet).
- **Override:** if Testnet is reset or Circle changes the issuer, set `USDC_ISSUER` at build time (emitted as `window.AYNQORA_CONFIG.usdcIssuer`, a public account id). An invalid value makes USDC fail with a clear message instead of falling back silently.
- **Trustline:** the wallet page has an "Habilitar USDC" button that signs a `changeTrust` operation in Varial (Testnet only, wallet account must equal the linked account, signed hash must equal the reviewed hash). It reserves 0.5 XLM.
- **Accepted assets:** only XLM and USDC from the configured issuer, in SEP-7 parsing, request creation, local proof verification and sending. Sending USDC checks the destination trustline before signing. The `verify-payment` Edge Function already compares asset code and issuer and was not changed.

## Google sign-in configuration

**Google sign-in is configured in Supabase; the project owner confirmed successful Google sign-in in the deployed site on December 9, 2026.** The following steps document configuration for maintainers: [docs/GOOGLE_OAUTH.md](./docs/GOOGLE_OAUTH.md).

Create a Google Cloud OAuth 2.0 web client and allow:

- **Authorized JavaScript origin:** `https://aynqora.vercel.app`
- **Authorized redirect URI:** `https://miekgftdsorknihtrnoa.supabase.co/auth/v1/callback`

Set Client ID/Secret in **Supabase Dashboard → Authentication → Sign In / Providers → Google**. Verify **Authentication → URL Configuration** site URL `https://aynqora.vercel.app` and redirect allowlist `https://aynqora.vercel.app/**`. Do not paste OAuth secrets in GitHub or ChatGPT.

## Running locally

Windows PowerShell with Node 22 and a separate development Supabase project. Stop on any nonzero exit code. Use only public settings in the local web build.

```powershell
if (!(Test-Path .env.local)) { Copy-Item .env.example .env.local }
# Configure the public development URL and publishable key before building.
npm.cmd ci
npm.cmd run check
npm.cmd test
npm.cmd run build
npx.cmd playwright install chromium
npm.cmd run test:e2e
# Optional live read-only check of Testnet and the production guest form
node scripts/check-reflector.mjs
npm.cmd run dev
```

The local static server does not provide the Vercel wallet or escrow endpoints. Use an isolated Preview for those tests.

### Unix-like shells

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
