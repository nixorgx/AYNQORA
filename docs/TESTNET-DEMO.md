# AYNQORA | Public Stellar workspace

Public route: `https://aynqora.vercel.app/#/explore/overview`.

The public workspace makes Stellar Testnet account tools accessible without requiring a registered AYNQORA account. It is **not equivalent to authenticated user data**: wallet watchlists, merchant information and requests made in this space remain in the visitor's browser. For private multi-device storage, sign in and use `#/app/overview`.

- **Wallet:** provide a public Stellar Testnet G-address or authorize a Varial (Freighter) extension set to Testnet. A public watch-only address is not proof of signing authority.
- **Receive:** enter an XLM amount and optional description; the request generates a memo, SEP-7 payment link and QR.
- **Scan:** use camera, image import or paste a link; validate the Testnet network and inspect recipient/amount/memo before signing.
- **Send:** build a Testnet transaction, approve inside the wallet and check its Horizon receipt. The site does not handle a private key.
- **Reconcile:** open the request and choose **Verificar**. The software looks for a matching confirmed Testnet payment (amount, memo, asset, destination and time) before recording it locally. Logged-in payments use server-side verification instead.
- **Mainnet:** view the public balance of a real active Mainnet account from the wallet view. This does not authorize transfers of real-value assets.

**Network fact:** Stellar Testnet assets have no monetary value. No real-money payment, bank QR, fiat withdrawal or Mainnet transfer is enabled in this release.

## Operational scope

There are two distinct sources of transaction records: blockchain-confirmed Testnet data, and browser-local preferences that users can alter or lose. Only the former is authoritative on-chain evidence. Logged-in payment requests are stored in owner-scoped Supabase records, and server verification marks their status.

For engineering review see [SECURITY.md](./SECURITY.md). For OAuth setup see [GOOGLE_OAUTH.md](./GOOGLE_OAUTH.md).
