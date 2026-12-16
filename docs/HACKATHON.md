# Build Your Bridge 2026 — AYNQORA submission checklist

Official event details: https://www.risein.com/programs/build-your-bridge-hackathon
Stellar Passport: https://demo.stellarpassport.xyz/hackathons/build-your-bridge-hackathon

As published on December 9, 2026: building Dec 8–20; submit by Dec 20, judging Dec 21–29, demo Dec 30. Rise In's page also shows a Dec 23 program end date; **the explicit submission deadline remains Dec 20**. Verify exact time in the submission dashboard.

Target track: **Payments & Remittances** (general Build Your Bridge). Fystack/Gaian bonus category requires separate provider integration; not claimed.

| Criterion | Evidence | Status | Next action |
| --- | --- | --- | --- |
| Public GitHub repo | https://github.com/nixorgx/AYNQORA | Verified | Link repo to Stellar Passport |
| Working product demo | Landing and SPA, deployed URL when available | Partial | Configure Supabase + wallet E2E |
| Real Stellar integration | Testnet Horizon queries; SEP-7; owner-signed flow code | Code implemented, signing E2E pending | Fund two test wallets, sign, submit, verify hash |
| README & reproducibility | `README.md`, `.env.example` | Implemented | External clean clone test |
| Usefulness and problem | Payments and invoices for small merchants | Documented | Add customer interviews / use cases |
| Team builder profiles + GitHub | Must be completed on Stellar Passport | Not verified | Confirm each profile |
| Submission materials | Below | In progress | Record evidence |
| Trustless Work (escrow) | "Cobro con garantía": backend, UI, migración y 144 tests con mocks (README, docs/TRUSTLESS_WORK_PLAN.md) | Implemented; **not run against the real API** | Real API key + factory address; one full cycle (deploy, fund, deliver, release) on Testnet |
| Fystack/Gaian special track | No integration | Not met | Only pursue if meaningful |

## Pitch deck (suggested, 7 slides)
1. AYNQORA — cross-border Testnet payments for merchants.
2. Merchant collection pain point in LATAM: proof, reconciliation, onboarding.
3. AYNQORA solution and two-view product architecture.
4. Live UI: create request → QR/SEP-7 → wallet approve → Stellar confirm → server verify.
5. Architecture: Supabase Auth/RLS + Stellar Horizon/SDK/Varial + Vercel frontend.
6. Security: no custody, strict Testnet and cryptographically verifiable receipts.
7. Demo link, GitHub, results, next milestones and business opportunity.

## 2–3 minute demo narration
- 00:00–00:20 — Real merchant problem and impact.
- 00:20–00:45 — AYNQORA landing and user path.
- 00:45–01:25 — Create invoice, share QR and receive test funds.
- 01:25–02:05 — Sign in Varial; submit on Testnet; show transaction explorer.
- 02:05–02:35 — Show confirmed invoice, isolated user data and no-custody architecture.
- 02:35–03:00 — Future plan and GitHub/URL.

**Do not record simulated flows as paid transactions.** Every evidence screenshot should display the real Testnet explorer transaction hash and should be reproducible.
