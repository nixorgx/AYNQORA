# AYNQORA public Testnet workspace (v0.4)

The hosted website has two **different**, explicitly separated modes:

1. `#/demo/overview` — **public Testnet workspace**, no sign-in and no database. This is immediately usable for watch-only Stellar Testnet balances, payments history, SEP-7 payment requests and QR flows. You can prepare a payment and, with a compatible Varial wallet set to Testnet, authorize and submit the transaction.
2. `#/app/overview` — **private account**, requires a verified Supabase Auth session. A dedicated Supabase instance is **not yet configured**. This route stays protected, as do `#/app/requests` and other private pages. Disabling the private route guard is not a valid workaround.

### Test the public workspace now

- Go to `https://aynqora.vercel.app/#/demo/overview` or click **Probar Testnet** on the landing.
- Open **Billetera** from the hamburger menu; enter a Stellar Testnet **public** key (starts with G) or connect the Varial extension set to Testnet.
- For an existing funded Testnet account, the balance and recent payment operations come from Stellar Horizon. An unactivated account returns a clear error, not a fake balance.
- Choose **Solicitudes de cobro**, enter a positive XLM amount, create a request, and open its QR or SEP-7 payment link.
- If you have a second funded Testnet wallet, use **Enviar pago** to review a payment, sign it inside Varial and wait for Horizon's confirmed hash. A fake or declined signature cannot mark the transfer successful.
- For an invoice, use **Verificar** with a **real** hash. The browser queries Horizon and checks successful transaction, text memo, recipient, native XLM amount and time window before recording a local status. **This status is only local and user-editable; it is not authoritative financial accounting.**

### Security limitations

- No email account, social login, personal cloud database or cross-device sync in demo mode.
- A public Stellar address does not prove control of a wallet and does not constitute authenticated ownership.
- Data written to `localStorage` can be edited or lost by the visitor. Guest requests should not be used for invoices that require authoritative receipts, reconciliation or audit trails.
- Mainnet, fiat rails, card payments and fiat conversions are **not supported**.
- Do not enter secret keys or recovery phrases anywhere on the website.
- Code-level tests use **mocked** Horizon responses for success/failure paths. The wallet signing flow and a real on-chain payment still require external end-to-end verification.

### Transition to real accounts

Create a dedicated Supabase project only after the account owner approves its cost and destination organization. Apply the committed schema with RLS, deploy the payment-verification Edge Function, configure public URL + publishable key, then verify login, ownership policies, and two-account Testnet flows. The guest workspace never elevates itself to a real account; migration of locally stored requests would need a separate, explicit and authorized import flow.
