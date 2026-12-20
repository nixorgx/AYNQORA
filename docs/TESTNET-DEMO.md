# AYNQORA | Demo para el jurado · Stellar Testnet

## Preparación

En [AYNQORA](https://aynqora.vercel.app) abre dos perfiles de navegador independientes. Usa un usuario y una billetera de Testnet por perfil. En cada uno, entra en `#/app/wallet` y verifica la propiedad con el mensaje SEP-53 para aynqora.vercel.app. Comprueba origen, cuenta y vencimiento. Una dirección de consulta no basta.

Reserva XLM para mínimos y comisiones. El cliente necesita además 1 XLM para el cobro y al menos 1 USDC de prueba para la garantía. Comprueba en Horizon las líneas de confianza de ambas cuentas para `GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5`. Anota saldos iniciales. Usa datos ficticios y pausa la grabación durante el acceso y las firmas.

Comprueba [el diagnóstico](https://aynqora.vercel.app/api/escrow-health) antes de ofrecer la garantía. Requiere ok, factory válida y wasmChecked verdadero. Esto no acredita que el proveedor acepte la clave ni que se hayan movido fondos. Prepara con antelación un ejemplo firmado y conciliado si vas a mostrar un comprobante de respaldo.

## Guion de 2 minutos y 30 segundos

**0:00–0:25 · El problema.** «Una imprenta de La Paz recibe pedidos desde otra ciudad o país. Una captura de pantalla no le permite saber qué factura se pagó. Vamos a identificar el pedido y comprobar el pago en Stellar. Todo lo que verán usa activos de prueba sin valor económico».

**0:25–1:05 · Venta directa.** En Cobrar, crea una solicitud persistente de 1 XLM por una impresión con referencia única. Abre el QR o el enlace `#/pay/<uuid>` en el perfil del cliente. Compara red, destino, importe, memo y comisión. El cliente firma una vez. En el comercio, verifica el pago y abre la transacción del comprobante en [Stellar Expert Testnet](https://stellar.expert/explorer/testnet). Muestra que el historial conserva el pago al recargar.

**1:05–2:10 · Trabajo por encargo.** «Para el segundo pedido, el cliente quiere revisar el diseño antes de pagar al comercio». En Cobrar → Con garantía crea un pedido de 1 USDC por una prueba de impresión. El único hito exige un PDF con el texto “Muestra A” centrado. Comparte `#/escrow/<uuid>` desde el borrador. El cliente firma el despliegue y comprueba el contrato y sus roles. En awaiting_funding firma por separado el depósito al contrato. Muestra el saldo de 1 USDC y funded. El comercio entrega la muestra, adjunta evidencia sin datos personales y firma. Espera delivered aunque la interfaz permita confirmar antes. El cliente revisa el PDF, acepta explícitamente y firma la liberación al comercio. Comisión de plataforma del 0 %. Muestra aparte los costes de red.

**2:10–2:30 · Conciliación.** Recarga ambos perfiles. Muestra released solo al confirmar la transacción y concilia el aumento de 1 USDC del comercio con el saldo final cero del contrato. «Cada persona firma en su billetera. La referencia en BOB es estimativa. La liquidación bancaria y los envíos Mainnet quedan fuera de esta prueba».

## Evidencia y contingencia

- Registra localmente dominio, SHA, hora de Bolivia, referencia ficticia, estado tras recarga, contrato y hashes públicos. En Horizon consulta `https://horizon-testnet.stellar.org/transactions/<hash>` y sus operaciones. Contrasta el saldo del contrato mediante Soroban RPC. No publiques sesiones, enlaces privados, claves ni datos personales.
- Si una operación tarda, consulta el hash, el contrato y la sincronización antes de repetir. Si el usuario rechaza la firma, comprueba que el estado no avance. Ensaya la cancelación en otro borrador. Simula la disputa por separado y explica que bloquea la liberación ordinaria hasta el arbitraje manual.
- Si falla el proveedor, usa evidencia anterior identificada con fecha y versión. Si no existe, limita la demostración al cobro comprobado o al recorrido de invitado identificado como práctica local. No presentes un estado simulado como pago. El tiempo del guion presupone respuestas rápidas. Espera la confirmación o pasa al respaldo.

## Public Stellar workspace

Public route: `https://aynqora.vercel.app/#/explore/overview`.

The public workspace makes Stellar Testnet account tools accessible without requiring a registered AYNQORA account. It is **not equivalent to authenticated user data**: wallet watchlists, merchant information and requests made in this space remain in the visitor's browser. For private multi-device storage, sign in and use `#/app/overview`.

- **Wallet:** provide a public Stellar Testnet G-address or authorize a Varial (Freighter) extension set to Testnet. A public watch-only address is not proof of signing authority.
- **Receive:** opening `#/explore/receive` automatically creates a persistent QR from the locally linked Testnet G-address. Enter an optional invoice amount and description to generate a second SEP-7 QR with a unique memo and pending reconciliation status; the QR is downloadable as PNG and the link can be shared.
- **Scan:** use camera, choose an image (decoded as soon as it is selected), or paste a card ID/link; detect SEP-7, card and public wallet payment links. Validate the Testnet destination and inspect the amount/memo before signing.
- **Send:** build a Testnet transaction, approve inside the wallet and check its Horizon receipt. The site does not handle a private key.
- **Reconcile:** open the request and choose **Verificar**. The software looks for a matching confirmed Testnet payment (amount, memo, asset, destination and time) before recording it locally. Logged-in payments use server-side verification instead.
- **Mainnet:** view the public balance of a real active Mainnet account from the wallet view. This does not authorize transfers of real-value assets.

**Network fact:** Stellar Testnet assets have no monetary value. No real-money payment, bank QR, fiat withdrawal or Mainnet transfer is enabled in this release.

## Operational scope

There are two distinct sources of transaction records: blockchain-confirmed Testnet data, and browser-local preferences that users can alter or lose. Only the former is authoritative on-chain evidence. Logged-in payment requests are stored in owner-scoped Supabase records, and server verification marks their status.

For engineering review see [SECURITY.md](./SECURITY.md). For OAuth setup see [GOOGLE_OAUTH.md](./GOOGLE_OAUTH.md).

