# AYNQORA × Trustless Work — Plan de "Cobro con garantía" (escrow)

**Estado:** plan **aprobado**. Backend y datos implementados en la rama `feat/escrow-backend` (migración sin aplicar); la UI está pendiente. Ver §0.
**Fecha de la investigación:** 10 de diciembre de 2026 · **Rama base:** `integration/wave2` (incluye la página pública `#/pay/<uuid>`).
**Plazo del hackatón:** entrega el 20 de diciembre de 2026 (ver `docs/HACKATHON.md`), así que el MVP tiene que caber en unos 3 o 4 días de trabajo.

Leyenda: **[confirmado]** = lo dice la documentación oficial o se comprobó contra la API pública · **[observado]** = comprobado con una petición sin credenciales y no documentado · **[a confirmar]** = no se pudo verificar; no se debe dar por hecho.

---

## 0. Decisiones aprobadas e implementación del backend (11 de diciembre de 2026)

**Decisiones del equipo** (respuestas a §14):
1. API **v2 beta** (`https://beta.api.trustlesswork.com`). Es la única URL aceptada por el servidor (lista de permitidas).
2. **El pagador despliega y fondea** (dos firmas).
3. Arbitraje **manual desde el backoffice de Trustless Work**: no hay panel ni endpoints de `resolve-dispute`/`withdraw-remaining-funds` en AYNQORA.
4. **Solo USDC de Testnet** (emisor de `src/utils.js`) y **comisión de plataforma 0 %** (constante en el servidor y `check` en la BD).

**Cambios respecto a las secciones 7–9:**
- **El pagador necesita sesión de AYNQORA.** Todos los endpoints exigen el Bearer de Supabase (no hay pagador anónimo). El pagador queda vinculado (`payer_user_id` + `payer_address`) cuando el servidor valida en cadena el contrato desplegado; `fund` y `approve_release` exigen ese mismo usuario **y** esa misma dirección.
- Variable `TRUSTLESS_WORK_API_URL` (no `TRUSTLESS_WORK_BASE_URL`). Sin `AYNQORA_ARBITER_USER_IDS` ni `AYNQORA_ESCROW_PLATFORM_FEE_PCT` (no hay panel de arbitraje y la comisión es fija en 0).
- **Inspección real del XDR en el servidor** (antes era fase 2) con `@stellar/stellar-sdk` 16.4.1 fijado (ver §0.1): una sola operación `invokeHostFunction`, contrato, función y argumentos iguales a la BD, árbol de autorización acotado, comisión máxima y validez ≤ 15 min. Al enviar, `api/_lib/stellar-xdr.js` exige el mismo cuerpo byte a byte y una firma ed25519 válida del firmante.
- **Saldo leído de Soroban RPC** (simulación de `balance` del USDC SAC del emisor configurado), sin depender de Trustless Work. `funded` exige además una transacción de fondeo de este escrow verificada en Horizon: exitosa, del pagador, con una única operación cuyo `asset_balance_changes` es una transferencia de USDC del pagador al contrato por el importe exacto.
- Sin `delete` del cliente: el comercio cancela un `draft` con la RPC `ayn_escrow_cancel`, que se niega si hay un despliegue en curso o enviado.
- Si el contrato es válido pero la sincronización ve un retroceso (p. ej. saldo 0 estando `funded`) la transición no se aplica; solo avanza por la máquina de estados (`TRANSITIONS` en JS = `ayn_escrow_transition_allowed` en SQL, comprobado por un test).

**Archivos:** `supabase/migrations/20261211030000_escrow.sql` (sin aplicar), `api/_lib/{trustless-work,escrow-rules,escrow-tx,stellar-xdr,soroban-balance,escrow-store,escrow-sync-core,escrow-http}.js`, `api/escrow-{action,submit,sync}.js`, métodos de escrow en `src/data.js`, pruebas `tests/{escrow-rules,escrow-tx,trustless-work,escrow-api,escrow-data}.test.js` y comprobaciones SQL locales en `supabase/tests/`. Documentación operativa en `docs/SECURITY.md` («Escrow»).

**Verificación de la API (10 de diciembre de 2026, sin API key):**
- Rutas que responden `401 AUTH_CREDENTIAL_MISSING` (existen): `POST /escrow/single-release/v2/{deploy, fund, change-milestone-status, approve-milestones, approve-and-release-milestones, dispute, release-funds, resolve-dispute, withdraw-remaining-funds, extend-ttl}`, `PUT /escrow/single-release/v2/update`, `POST /stellar/send-transaction`, `GET /escrow/single-release/v2/{contractId}`, `GET /escrows/{contractId}`, `GET /escrows/financial`.
- Rutas que responden `404` (no existen): `/v2/fund-escrow`, `/v2/dispute-escrow`, `POST /v2/update-escrow`, `/helper/send-transaction`, `/v2/fund` sin prefijo.
- `GET /escrow/single-release/v2/escrow-balances` responde 401, **pero eso no prueba que exista**: también encaja con `GET …/v2/{contractId}` (una ruta inventada como `…/v2/escrow-balance` también da 401). Está en la documentación oficial; **[a confirmar con key]**.
- Cuerpos y respuestas tomados del OpenAPI embebido en la documentación v2: `DeployEscrowV2Dto`, `FundEscrowV2Dto`, `ChangeMilestoneStatusV2Dto`, `ApproveAndReleaseMilestonesV2Dto`, `DisputeEscrowV2Dto`, `UnsignedTransactionResponse {unsignedXdr, txHash, contractId?}`, `SendTransactionResponse {txHash, ledger, code?, contractId?, escrow?}`, `SingleReleaseV2EscrowResponse`, `EscrowBalanceResponse {address, balance, decimals}`. **Ninguna respuesta real se ha observado**: las pruebas usan fixtures escritos a partir de la documentación.
- Resuelto por el catálogo de errores: `ESCROW_ADMIN_ADDRESS_OVERLAPS_WITH_OTHER_ROLE` confirma que **admin no puede coincidir con platform**; `ESCROW_MILESTONE_APPROVED_CANT_CHANGE_PROPERTIES` sugiere que `update` se bloquea tras una aprobación, pero no con saldo sin aprobar **[a confirmar]**.

### 0.1 Revisión de seguridad independiente (2 HIGH, 5 MEDIUM) y correcciones

- **H1 (XDR):** la primera versión solo comprobaba tipo de sobre, origen y hash, y el hash lo daba el propio TW, así que un TW malicioso podía hacer firmar cualquier cosa. Ahora `api/_lib/escrow-tx.js` parsea la transacción con el SDK y la compara con la BD acción por acción. Las pruebas cubren XDRs hostiles: SetOptions, AccountMerge, Payment extra, varias operaciones, fee-bump, timebounds ausentes o largos, importe distinto, transferencia autorizada a un tercero, credenciales de dirección y raíz de autorización distinta.
- **H2:** antes de construir (`fund`, `approve_release`, `deliver`, `dispute`) y otra vez antes de enviar, el servidor vuelve a leer y validar el contrato contra los roles guardados en la fila. Si no coincide, marca `tampered` (evento y aviso a las dos partes) y responde 409.
- **M1:** los intents se cuentan en BD antes de llamar a TW. `escrow-sync` queda limitado por usuario (30/min) y restringido a las partes, o al que intenta desplegar mientras el escrow sigue en `draft`/`awaiting_funding`.
- **M2:** campo opcional `expected_payer_address` en el borrador; límite de intents por usuario **y** escrow; al vincular se recorren todos los despliegues enviados; el comercio puede cancelar si los intents vivos no son del pagador esperado.
- **M3:** la verificación de la billetera del comercio se exige en `deploy` y `deliver`, y un trigger impide desvincular una billetera con escrows abiertos.
- **M4:** roles guardados por fila; RPC de operador `ayn_escrow_operator_reset` (solo service_role, con nota y evento); `tampered` avisa al comercio y al pagador.
- **M5:** saldo desde Soroban RPC y verificación en Horizon de la operación de fondeo (contrato e importe).
- **LOW:** `id` fuera del grant de insert; filtro de texto ampliado (U+200B–U+200F, U+2028/2029, U+FEFF); logs de seguridad estructurados sin PII; límite de tamaño por streaming; mensaje claro cuando un intent se quema por un fallo de TW.

**Confirmado en el código fuente público** (`Trustless-Work/trustlesswork-smart-contract-stellar`, rama `single-release-main-v2-cctp`, leído el 11-12-2026; **falta confirmar que beta.api despliega esta versión**):
- Nombres y orden de argumentos: `tw_new_single_release_escrow(signer, wasm_hash, salt, init_fn, init_args, constructor_args)`, `fund_escrow(signer, expected_escrow, amount)`, `approve_and_release_milestones(signer, indices)`, `change_milestone_status(updates, service_provider)` y `dispute_escrow(signer, reason)`.
- Comisión de Trustless Work: `TRUSTLESS_WORK_FEE_BPS = 30` (0,3 %).
- `update_escrow` no puede cambiar admin ni platform, se rechaza en disputa y, con `FundedAmount > 0`, rechaza cualquier cambio de roles, importe, comisión o trustline.

**Sigue sin confirmarse:**
- La dirección de la fábrica, que es obligatoria en `AYNQORA_ESCROW_FACTORY_CONTRACTS`: sin ella la función queda desactivada.
- El hash del WASM.
- Si `initialize_escrow` aparece en el árbol de autorización del firmante (se tolera solo esa llamada exacta).
- Los timebounds que pone TW: si superan 15 minutos, el servidor rechaza la transacción.
- Si la versión desplegada bloquea `update` con saldo.

**Hasta confirmarlo con Trustless Work, el modelo sirve solo para Testnet.** Las mitigaciones frente a admin y árbitro **no son suficientes** para dinero real. Se recomienda:
- multisig 2 de 3 para cada uno de esos roles;
- una política de arbitraje publicada;
- un registro de las distributions de cada resolución;
- avisar a ambas partes ante cualquier `update` o resolución.

Detalle en `docs/SECURITY.md`.

**Pendiente de confirmar con una key real:** que `trustline.address` del escrow leído sea el emisor `G…` (el servidor lo exige); que la cuenta de origen del XDR de cada acción sea el firmante (el servidor lo exige y rechaza lo contrario); la forma real de `escrow-balances` y `decimals = 7`; que las firmas de las billeteras (Freighter/xBull/etc.) no re-preparen la transacción (cambiaría el hash y el envío se rechazaría).

---

## 1. Resumen

- Trustless Work (TW) ofrece escrow como servicio sobre contratos Soroban. Su API REST **nunca firma**: cada escritura devuelve un XDR sin firmar que firma la billetera del rol correspondiente. Después se envía con `POST /stellar/send-transaction` **[confirmado]**.
- Recomendación: usar la **API v2 (Core API, beta, solo Testnet)** en `https://beta.api.trustlesswork.com`, con escrow **single-release** de **un hito** y solo **USDC de Testnet** (emisor `GBBD47IF…FLA5`, el mismo que ya usa AYNQORA) **[confirmado]**.
- Roles propuestos:
  - **Pagador:** approver y release signer, así que confirma la entrega y libera los fondos con una sola firma.
  - **Comercio:** service provider y receiver.
  - **AYNQORA:** platform y admin, en una billetera "fría" sin clave en servidores.
  - **Árbitro:** una billetera AYNQORA **distinta** que actúa como dispute resolver.
- La API key de TW vive **solo** en Vercel como variable de servidor. El navegador nunca la ve: todas las llamadas pasan por nuevos endpoints en `api/`.
- El estado de AYNQORA (`funded`, `released`, `disputed`…) **lo deriva solo el servidor** leyendo el contrato con `GET /escrow/single-release/v2/{contractId}`, que lee la cadena, y comprobando las transacciones en Horizon. Nunca se toma lo que diga el cliente.
- Riesgo principal: el contrato **no tiene vencimiento ni reembolso automático** **[confirmado: el esquema no tiene campos de plazo]**. Los fondos se mueven solo con una liberación del pagador o con una resolución del árbitro. Hace falta un procedimiento operativo de arbitraje.

---

## 2. Fuentes consultadas (oficiales)

| Tema | URL |
| --- | --- |
| Portada de la documentación e índice | https://docs.trustlesswork.com/ · https://docs.trustlesswork.com/trustless-work/llms.txt |
| Índice v2 | https://docs.trustlesswork.com/trustless-work/v2-en/llms.txt · https://docs.trustlesswork.com/trustless-work/v2-en/api-rest/llms.txt |
| Introducción a la API v2 (URL base, autenticación, flujo XDR) | https://docs.trustlesswork.com/trustless-work/v2-en/api-rest/introduction |
| Migración de v1 a v2 | https://docs.trustlesswork.com/trustless-work/v2-en/introduction/developer-resources/migrating-from-version-1 |
| Despliegue v2 | https://docs.trustlesswork.com/trustless-work/v2-en/api-rest/deploy/initialize-escrow |
| Fondeo v2 | https://docs.trustlesswork.com/trustless-work/v2-en/api-rest/deploy/fund-escrow |
| Cambio de estado de hito v2 | https://docs.trustlesswork.com/trustless-work/v2-en/api-rest/deploy/change-milestone-status |
| Aprobación de hitos v2 | https://docs.trustlesswork.com/trustless-work/v2-en/api-rest/deploy/change-milestone-flag |
| Aprobación y liberación en una transacción v2 | https://docs.trustlesswork.com/trustless-work/v2-en/api-rest/deploy/approve-and-release-milestones |
| Liberación v2 | https://docs.trustlesswork.com/trustless-work/v2-en/api-rest/deploy/release-funds |
| Disputa v2 | https://docs.trustlesswork.com/trustless-work/v2-en/api-rest/deploy/change-dispute-flag |
| Resolución v2 | https://docs.trustlesswork.com/trustless-work/v2-en/api-rest/deploy/resolving-disputes |
| Retiro del saldo restante v2 | https://docs.trustlesswork.com/trustless-work/v2-en/api-rest/deploy/withdraw-remaining-funds |
| Actualización del escrow v2 (admin) | https://docs.trustlesswork.com/trustless-work/v2-en/api-rest/deploy/update-escrow-properties |
| Lectura del escrow v2 | https://docs.trustlesswork.com/trustless-work/v2-en/api-rest/escrow-information/get-escrow |
| Envío de la transacción v2 | https://docs.trustlesswork.com/trustless-work/v2-en/api-rest/stellar/send-transaction |
| Roles v2 | https://docs.trustlesswork.com/trustless-work/v2-en/introduction/technology-overview/roles-in-trustless-work |
| Esquema y comisiones v2 | https://docs.trustlesswork.com/trustless-work/v2-en/introduction/developer-resources/schema |
| Solicitud de API key | https://docs.trustlesswork.com/trustless-work/v2-en/introduction/developer-resources/request-api-key |
| Tokens de Testnet (USDC) | https://docs.trustlesswork.com/trustless-work/v2-en/introduction/stellar-and-soroban-the-backbone-of-trustless-work/testnet-tokens |
| SDK de JS | https://docs.trustlesswork.com/trustless-work/v2-en/escrow-js-sdk/getting-started |
| Diseño, roles y ciclo de vida (v1) | https://docs.trustlesswork.com/trustless-work/introduction/technology-overview.md |
| Comisión de protocolo del 0,3 % (v1) | https://docs.trustlesswork.com/trustless-work/introduction/technology-overview/escrow-lifecycle/release-phase |
| API REST v1 (URL base, límite 50/60 s) | https://docs.trustlesswork.com/trustless-work/api-rest/introduction.md |
| Despliegue y envío v1 | https://docs.trustlesswork.com/trustless-work/api-rest/deploy/initialize-escrow.md · https://docs.trustlesswork.com/trustless-work/api-rest/helpers/send-transaction.md |
| Swagger v1 (Testnet) | https://dev.api.trustlesswork.com/docs (JSON: `/docs-json`) |
| Backoffice (API keys) | https://backoffice.trustlesswork.com · dApp v1: https://dapp.trustlesswork.com |
| GitHub | https://github.com/Trustless-Work |
| Faucet de USDC de Circle | https://faucet.circle.com/ |

**Comprobaciones directas [observado]:** se enviaron peticiones sin API key a `beta.api.trustlesswork.com`.
- Estas rutas responden `401 AUTH_CREDENTIAL_MISSING`, señal de que existen: `/escrow/single-release/v2/{deploy, fund, approve-milestones, approve-and-release-milestones, change-milestone-status, release-funds, dispute, resolve-dispute, withdraw-remaining-funds}`, `/stellar/send-transaction` y `GET /escrows/{id}`.
- `/v2/fund-escrow` y `/v2/dispute-escrow` responden **404**. La guía de migración las menciona con esos nombres, pero **son incorrectas**: las rutas válidas son `/v2/fund` y `/v2/dispute`.
- Las cabeceras de respuesta indican `x-ratelimit-limit: 60` y `x-ratelimit-limit-ip: 600` con ventana de 60 s. La documentación v2 no publica estos límites.

---

## 3. Lo que confirmamos de Trustless Work

### 3.1 Entornos y autenticación
| | v1 (producción) | v2 Core API (beta) |
| --- | --- | --- |
| Testnet | `https://dev.api.trustlesswork.com` | `https://beta.api.trustlesswork.com` |
| Mainnet | `https://api.trustlesswork.com` | no documentado |
| Autenticación | `x-api-key` | `x-api-key: <id>.<secret>` o `Authorization: Bearer <jwt>` |
| Escritura | devuelve `unsignedTransaction` | devuelve `{ unsignedXdr, txHash, contractId? }` |
| Envío | `POST /helper/send-transaction` | `POST /stellar/send-transaction` `{ signedXdr }` |
| Errores | ad hoc | RFC 9457 Problem Details (`type,title,status,code,detail,traceId`) |

- La key se obtiene en el backoffice conectando una billetera, en el menú *API Keys → Generate*. Se muestra **una sola vez**, y la documentación pide **no exponerla nunca en el cliente** **[confirmado]**.
- Las keys de v1 y v2 **no son intercambiables** **[confirmado]**. Falta comprobar si la key del backoffice actual funciona con `beta.` **[a confirmar]**.
- Hay errores documentados como `API_KEY_LIMIT_REACHED`, `AUTH_KEY_EXPIRY_TOO_FAR` y `AUTH_INSUFFICIENT_ROLE`. Eso indica que las keys tienen caducidad, roles y un número máximo. Los valores concretos están **[a confirmar]**.

### 3.2 Roles v2 (`roles` en el despliegue)
`approvers[]`, `serviceProviders[]`, `releaseSigners[]` y `disputeResolvers[]` admiten hasta 5 direcciones cada uno. Además: `platform`, `receiver`, `admin` y `observers[]` (este último opcional).

Restricciones **[confirmado]**:
- `admin` debe ser distinto de **todos** los demás roles. La guía de roles permite admin + platform; la página de despliegue dice "distinto de todos". Es contradictorio y queda **[a confirmar]**.
- `disputeResolvers` no puede coincidir con approver, service provider, release signer, **platform** ni con el receiver.
- Pueden coincidir approver + release signer (habilita `approve-and-release-milestones`) y receiver + service provider.
- Pueden abrir una disputa todos los roles **excepto** los resolvers. El fondeador **no es un rol** y no obtiene permisos por fondear.

### 3.3 Endpoints v2 de single-release que usaríamos
| Acción | Endpoint | Firma | Cuerpo |
| --- | --- | --- | --- |
| Desplegar | `POST /escrow/single-release/v2/deploy` | `signer` (cualquiera; el issuer no tiene poderes) | `signer, engagementId, title, description, roles{…}, amount, platformFee (%), milestones[{description, approvalsTarget}], trustline{symbol,address}\|{contractId}` → devuelve también `contractId` (dirección futura) |
| Fondear | `POST /escrow/single-release/v2/fund` | depositante | `contractId, signer, amount` |
| Marcar entregado | `POST /escrow/single-release/v2/change-milestone-status` | service provider | `contractId, serviceProvider, updates[{index,newStatus,newEvidence?}]` |
| Aprobar | `POST /escrow/single-release/v2/approve-milestones` | approver | `contractId, approver, milestoneIndexes[]` |
| Aprobar y liberar | `POST /escrow/single-release/v2/approve-and-release-milestones` | approver **y** release signer | `contractId, signer, milestoneIndexes[]` |
| Liberar | `POST /escrow/single-release/v2/release-funds` | release signer | `contractId, releaseSigner` |
| Disputar | `POST /escrow/single-release/v2/dispute` | cualquier rol salvo resolver | `contractId, signer, reason (≤500)` |
| Resolver | `POST /escrow/single-release/v2/resolve-dispute` | dispute resolver | `contractId, disputeResolver, distributions[{address,amount}]` (la suma tiene que ser **igual** al saldo) |
| Retirar el resto | `POST /escrow/single-release/v2/withdraw-remaining-funds` | dispute resolver | igual que resolver; solo después de liberar o resolver |
| Leer (en cadena) | `GET /escrow/single-release/v2/{contractId}` | — | devuelve `amount, platformFee, trustline, roles, milestones[].approvals{target,approvalCount,approvedBy}, dispute{isDisputed,reason,resolved}, released`. **`balance` siempre vale 0** en este endpoint |
| Leer saldo (modelo de lectura) | `GET /escrows/{contractId}` o `GET /escrows/financial?contractIds=` | — | forma exacta de la respuesta **[a confirmar]** |
| Enviar | `POST /stellar/send-transaction` | — | `signedXdr` → `txHash, ledger, code?` (`STELLAR_TX_SUBMITTED`, `…_INDEXER_LAGGING`) o `contractId, escrow` en los despliegues |

Notas:
- `txHash` solo coincide si se firma el XDR **exactamente como lo devolvió la API**. Encaja con la comprobación de hash que ya hace `src/wallet.js`.
- La lectura en cadena puede fallar con `STELLAR_STATE_ARCHIVED` si caduca el TTL del contrato. Existe `/v2/extend-ttl`; su cuerpo está **[a confirmar]**.

### 3.4 Activos y comisiones
- **USDC de Testnet:** emisor `GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5`. Se obtiene en faucet.circle.com y requiere trustline **[confirmado]**. AYNQORA ya usa ese emisor en `src/utils.js`.
- **XLM** como activo del escrow, mediante el SAC nativo y `trustline.contractId`: **[a confirmar]**. La documentación solo menciona USDC. **Propuesta: el escrow admite solo USDC.**
- `platformFee` se expresa en **porcentaje** en la API (1 = 1 %) y en basis points en el contrato **[confirmado]**.
- **Comisión de protocolo de TW: 0,3 %** fija al liberar, según la documentación v1 **[confirmado en v1]**. En v2 solo dice que "se descuentan las comisiones en cadena", sin cifra **[a confirmar]**. El receptor cobra el neto.
- Tampoco está claro si `resolve-dispute` también descuenta comisiones a las distribuciones **[a confirmar]**.
- `fund` no indica si el importe debe ser igual a `amount` ni si se permiten varios depósitos parciales **[a confirmar]**. Propuesta: fondear exactamente `amount`.

---

## 4. Cómo encaja en el código actual

Estado actual relevante, leído en `integration/wave2`:
- `src/app.js`: SPA con vistas como plantillas de texto, `state` global y `resolvePage` en `src/routes.js`. Ya existe la **página pública `#/pay/<uuid>`** (`src/pay.js`), que se alimenta de la RPC `ayn_public_request` (SECURITY DEFINER, solo búsqueda por id exacto).
- `src/wallet.js` + `src/wallet-kit.js`: firma con Stellar Wallets Kit (Varial, xBull, Albedo, LOBSTR, WalletConnect). `signReviewedAndSubmit` verifica que el hash firmado sea igual al revisado y que la firma corresponda al remitente. Luego envía a **Horizon**. Los XDR Soroban de TW necesitan una variante: firmar y comprobar el hash igual, pero enviar mediante el proxy.
- `src/data.js`: acceso a Supabase con RLS. Las solicitudes se insertan desde el cliente con `status='pending'` y solo con una billetera **verificada** (SEP-53).
- `api/_lib/server.js`: comprobaciones previas (POST, mismo origen, tamaño máximo), `authenticate` contra `/auth/v1/user`, `serviceHeaders` con service role y `checkedFetch` con timeout y `redirect:'error'`. **Sin dependencias npm en el backend**; los proxys nuevos siguen ese patrón con `fetch` nativo.
- `supabase/functions/verify-payment`: patrón de verificación en servidor (Horizon, RPC con service role, auditoría y límite de peticiones). El flujo de escrow replica la idea: **el servidor confirma, el cliente nunca escribe el estado**.
- `vercel.json`: hay CSP con `connect-src 'self' … soroban-testnet.stellar.org`. Como el navegador solo hablaría con `/api/*`, **no hace falta abrir la CSP a TW**.
- Ya existen `api/fund-testnet.js`, `api/wallet-challenge.js` y `api/verify-wallet.js` (3 funciones). En el plan Hobby de Vercel el límite es de 12 por despliegue **[a confirmar para el plan del proyecto]**.

### 4.1 Arquitectura propuesta

```
 Navegador (pagador o comercio)                   Vercel Functions (servidor)                       Externos
 ┌───────────────────────────┐   POST /api/escrow-action   ┌───────────────────────────────┐  x-api-key  ┌─────────────────────┐
 │ src/escrow.js             │ ──────────────────────────▶ │ api/escrow-action.js          │ ──────────▶ │ beta.api.trustless  │
 │  - pide XDR               │ ◀── {intentId,unsignedXdr,  │  - authz por acción y rol     │ ◀────────── │ work.com (v2)       │
 │  - firma con wallet-kit   │      txHash}                │  - payload construido por el  │             └─────────────────────┘
 │  - compara hash           │                             │    servidor desde la BD       │
 │                           │   POST /api/escrow-submit   │  - guarda intent (txHash)     │             ┌─────────────────────┐
 │                           │ ──────────────────────────▶ │ api/escrow-submit.js          │ ──────────▶ │ /stellar/send-tx    │
 │                           │ ◀── {status, txHash}        │  - envía signedXdr vía TW     │             └─────────────────────┘
 │ #/escrow/<uuid> (público) │                             │  - txHash == intent.txHash    │             ┌─────────────────────┐
 │ #/app/requests (comercio) │   POST /api/escrow-sync     │  - sincroniza (ver §8)        │ ──────────▶ │ Horizon Testnet     │
 │                           │ ──────────────────────────▶ │ api/escrow-sync.js            │             └─────────────────────┘
 └───────────────────────────┘                             │  - lee el contrato y valida   │
          │ rpc ayn_public_escrow (anon, solo lectura)     │  - escribe con service_role   │
          ▼                                                └───────────────────────────────┘
   Supabase (RLS) ◀──────────────────────────────────────────────── service_role
```

Archivos nuevos propuestos:
- `api/_lib/trustless-work.js`: cliente mínimo con `fetch`. Lee `TRUSTLESS_WORK_API_KEY` y `TRUSTLESS_WORK_BASE_URL`, aplica timeout y `redirect:'error'` y mapea los Problem Details a mensajes en español. Incluye los **constructores puros de payload**, que se pueden probar sin red.
- `api/_lib/escrow-rules.js`: funciones puras sin E/S. `buildDeployPayload(row, env, payer)`, `authorizeAction(action, actor, row)`, `deriveStatus(onchain, balance, row, env)` y `validateOnchainEscrow(onchain, row, env)`.
- `api/escrow-action.js`, `api/escrow-submit.js` y `api/escrow-sync.js` (3 funciones nuevas; 6 en total).
- `src/escrow.js`: cliente del navegador (pedir XDR, firmar, enviar, consultar) más la vista pública `renderEscrowView`, siguiendo el patrón de `src/pay.js`.
- `supabase/migrations/2026121103xxxx_escrow.sql`: ver §7.
- Pruebas: `tests/escrow-rules.test.js`, `tests/escrow-api.test.js` (con `fetch` simulado) y `tests/escrow-page.test.js`.

---

## 5. Roles propuestos

| Rol de TW | Quién | Dirección | Justificación |
| --- | --- | --- | --- |
| `approvers` = [pagador] | Pagador | la conecta en la página pública | Solo quien pagó puede dar el visto bueno a la entrega. |
| `releaseSigners` = [pagador] | Pagador | misma | Permite `approve-and-release-milestones`: **una sola firma** para "Confirmar entrega". |
| `serviceProviders` = [comercio] | Comercio | billetera **verificada** (SEP-53) de la solicitud | Marca "entregado" con evidencia opcional. |
| `receiver` | Comercio | misma | Cobra el neto al liberar. Combinación permitida con service provider. |
| `platform` | AYNQORA | `AYNQORA_ESCROW_PLATFORM_ADDRESS` | Recibe el `platformFee`, que en el MVP es **0 %**. |
| `admin` | AYNQORA (operación) | `AYNQORA_ESCROW_ADMIN_ADDRESS`, billetera fría | Debe ser distinto de los roles operativos. **Nunca** se usa en el flujo normal. |
| `disputeResolvers` = [árbitro] | AYNQORA (arbitraje) | `AYNQORA_ESCROW_RESOLVER_ADDRESS` | Tiene que ser distinto de platform y del receiver. Lo opera una persona con su propia billetera. |
| `observers` | (vacío) | — | — |
| `signer` del despliegue | Pagador | — | El issuer no tiene poderes; quien despliega paga la comisión de red. |

**Por qué despliega el pagador.** `approvers` y `releaseSigners` deben llevar la dirección del pagador, que no se conoce cuando el comercio crea la solicitud. Hay dos opciones:
- **(A, recomendada)** El pagador abre el enlace, conecta su billetera y firma **dos transacciones**: desplegar y fondear.
- **(B)** El pagador "reserva" la solicitud con su dirección y el comercio despliega después. Es asíncrono y empeora la experiencia en una demo.

Las direcciones de AYNQORA son **públicas** (G…) y van en variables de entorno de servidor. **No hay ninguna clave privada de AYNQORA en Vercel ni en Supabase.**

**Advertencia de custodia.** El contrato no es custodia de AYNQORA, pero **el árbitro puede redirigir todo el saldo** de un escrow en disputa a cualquier dirección. **El admin** puede reescribir las propiedades del escrow con `update` (roles, receiver e importe incluidos). No se sabe si eso está bloqueado una vez fondeado **[a confirmar]**. En la práctica, AYNQORA tiene un poder de decisión sobre los fondos que hay que declarar en la interfaz y en el pitch. Las billeteras admin y árbitro deben protegerse como claves de alto valor, aunque estén en Testnet.

---

## 6. Flujo de estados

### 6.1 Estados de AYNQORA (`ayn_escrow_requests.status`)
| Estado | Significado | Origen |
| --- | --- | --- |
| `draft` | El comercio creó la solicitud; aún no hay contrato | insert del cliente (RLS) |
| `awaiting_funding` | Contrato desplegado y validado en cadena; saldo < importe | sincronización del servidor |
| `funded` | Saldo ≥ importe; esperando la entrega | sincronización del servidor |
| `delivered` | El comercio marcó el hito como `completed` (solo informativo) | sincronización del servidor (`milestones[0].status`) |
| `released` | `released=true` en cadena | sincronización del servidor |
| `disputed` | `dispute.isDisputed && !dispute.resolved` | sincronización del servidor |
| `resolved` | `dispute.resolved=true` | sincronización del servidor |
| `cancelled` | El comercio cancela un `draft` sin contrato | RPC o servidor (solo desde `draft`) |
| `expired` | Un `draft` sin fondear pasada su fecha de expiración | se calcula en la lectura (no hay cron en el MVP; no se guarda) |
| `tampered` | Los roles, el importe o el activo leídos en cadena ya no coinciden con lo validado (p. ej. `update` del admin) | sincronización del servidor; bloquea acciones y avisa |

### 6.2 Diagrama

```
  [comercio crea]                      [pagador: conecta billetera]
       │                                         │
       ▼                                         ▼
   ┌───────┐  pagador firma DEPLOY   ┌──────────────────┐  pagador firma FUND  ┌────────┐
   │ draft │ ──────────────────────▶ │ awaiting_funding │ ───────────────────▶ │ funded │
   └───────┘                         └──────────────────┘                      └────────┘
     │   │                                   │                                   │   │
     │   └─ expires_at vencido ─▶ expired    │ (fondeo fallido: reintentar)      │   │ comercio firma
     └─ comercio cancela ─▶ cancelled        │                                   │   │ CHANGE-MILESTONE-STATUS
                                                                                 │   ▼ ("completed" + evidencia)
                                                                                 │ ┌───────────┐
                                                                                 │ │ delivered │
                                                                                 │ └───────────┘
                                                                                 │   │
                       pagador firma APPROVE-AND-RELEASE ("Confirmar entrega") ◀─┴───┘
                                                                                 │
                                                                                 ▼
                                                                            ┌──────────┐
                                                                            │ released │  (comercio recibe el neto:
                                                                            └──────────┘   importe − 0,3 % TW − platformFee)
   funded / delivered ── pagador o comercio firma DISPUTE(reason) ──▶ ┌──────────┐
                                                                      │ disputed │  (liberación y retiro congelados)
                                                                      └──────────┘
                                                                           │ árbitro firma RESOLVE-DISPUTE
                                                                           │ distributions (suma = saldo):
                                                                           │ reembolso total, pago total o reparto
                                                                           ▼
                                                                      ┌──────────┐
                                                                      │ resolved │ ─▶ (opcional) árbitro: WITHDRAW-REMAINING-FUNDS para el resto
                                                                      └──────────┘
```

### 6.3 Qué firma cada parte (todo con su propia billetera, vía Stellar Wallets Kit)
| Momento | Firmante | Endpoint de TW | Botón |
| --- | --- | --- | --- |
| Despliegue | Pagador | `/v2/deploy` | "Fondear" (paso 1 de 2) |
| Fondeo | Pagador | `/v2/fund` | "Fondear" (paso 2 de 2) |
| Entrega (opcional) | Comercio | `/v2/change-milestone-status` | "Marcar como entregado" |
| Confirmación | Pagador | `/v2/approve-and-release-milestones` | "Confirmar entrega" |
| Disputa | Pagador o comercio | `/v2/dispute` | "Disputar" |
| Resolución | Árbitro | `/v2/resolve-dispute` | panel de arbitraje (ver §13) |
| Retiro del resto | Árbitro | `/v2/withdraw-remaining-funds` | panel de arbitraje |

Requisitos previos en cadena:
- El **pagador** necesita XLM para comisiones y la renta del contrato, una trustline de USDC y saldo de USDC.
- El **comercio** necesita trustline de USDC para recibir. Ya existe el botón "Habilitar USDC" (`enableUsdcTrustline`).
- El **árbitro** necesita trustline de USDC solo si recibe fondos (no debería).

---

## 7. Modelo de datos (migración propuesta, NO aplicada)

Archivo propuesto: `supabase/migrations/20261211030000_escrow.sql`. Depende de las migraciones core, wallet_ownership y public_pay_page. Se crea una **tabla separada** en lugar de ampliar `ayn_payment_requests`. Esa tabla tiene restricciones (`memo` obligatorio, `status in (pending,paid,cancelled)`, `ayn_paid_proof`) que no encajan con el escrow, y mezclarlas rompería `verify-payment` y la página `#/pay`.

```sql
-- Borrador: revisar con database-reviewer antes de aplicar.
create table public.ayn_escrow_requests (
  id uuid primary key default gen_random_uuid(),           -- también es el engagementId de TW
  user_id uuid not null references auth.users(id) on delete cascade,
  merchant_address text not null check (merchant_address ~ '^G[A-Z2-7]{55}$'),
  amount numeric(20,7) not null check (amount > 0 and amount <= 1000000),
  asset_code text not null default 'USDC' check (asset_code = 'USDC'),
  asset_issuer text not null check (asset_issuer ~ '^G[A-Z2-7]{55}$'),
  concept text not null default '' check (char_length(concept) <= 90),
  platform_fee_pct numeric(5,2) not null default 0 check (platform_fee_pct between 0 and 5),
  status text not null default 'draft' check (status in
    ('draft','awaiting_funding','funded','delivered','released','disputed','resolved','cancelled','tampered')),
  network text not null default 'testnet' check (network = 'testnet'),
  payer_address text check (payer_address is null or payer_address ~ '^G[A-Z2-7]{55}$'),
  contract_id text unique check (contract_id is null or contract_id ~ '^C[A-Z2-7]{55}$'),
  funded_amount numeric(20,7),
  dispute_reason text check (dispute_reason is null or char_length(dispute_reason) <= 500),
  onchain_snapshot jsonb,                                   -- última lectura validada (para auditoría)
  last_synced_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '7 days'),  -- solo aplica a draft
  constraint ayn_escrow_contract_after_draft check (status in ('draft','cancelled') or contract_id is not null)
);
create index ayn_escrow_user_date on public.ayn_escrow_requests(user_id, created_at desc);

-- Historial de transacciones (solo servidor).
create table public.ayn_escrow_events (
  id bigint generated by default as identity primary key,
  escrow_id uuid not null references public.ayn_escrow_requests(id) on delete cascade,
  action text not null check (action in ('deploy','fund','deliver','approve_release','dispute','resolve','withdraw','sync')),
  actor_address text check (actor_address is null or actor_address ~ '^G[A-Z2-7]{55}$'),
  tx_hash text unique check (tx_hash is null or tx_hash ~ '^[a-f0-9]{64}$'),
  created_at timestamptz not null default now()
);

-- Intenciones: XDR construidos por el servidor y pendientes de firma (solo servidor; caducan a los 10 minutos).
create table public.ayn_escrow_intents (
  id uuid primary key default gen_random_uuid(),
  escrow_id uuid not null references public.ayn_escrow_requests(id) on delete cascade,
  action text not null,
  signer text not null check (signer ~ '^G[A-Z2-7]{55}$'),
  tx_hash text not null check (tx_hash ~ '^[a-f0-9]{64}$'),
  predicted_contract_id text,
  client_ip_hash text,                                      -- para limitar peticiones anónimas, sin guardar la IP en claro
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '10 minutes'),
  submitted_at timestamptz
);
```

**RLS y permisos** (mismo patrón que las migraciones actuales):
- Todas las tablas con RLS activado y `revoke all … from anon, authenticated`.
- `ayn_escrow_requests`:
  - `select` para `authenticated` sobre `user_id = auth.uid()`.
  - `insert` solo de las columnas `(id, user_id, merchant_address, amount, asset_code, asset_issuer, concept, network)`, con política `status='draft'` y `merchant_address` igual a una billetera **verificada** del usuario (igual que `ayn_request_insert`).
  - `delete` del dueño solo en `draft`. **Sin `update`** para clientes.
- `ayn_escrow_events` e `ayn_escrow_intents`: sin grants para clientes; solo `service_role`.
- El comercio lee el historial mediante una vista o RPC opcional en fase 2.
- `ayn_public_escrow(p_id uuid)`: SECURITY DEFINER con `search_path=''`, como `ayn_public_request`. Devuelve solo:
  - `business_name, amount::text, asset_code, asset_issuer, concept, status, expires_at, merchant_address, wallet_verified, contract_id, payer_address, network`.
  - Sin `user_id`, sin correo y sin snapshot.
  - `grant execute … to anon, authenticated`.
- Límite de peticiones anónimas: trigger `before insert` en `ayn_escrow_intents` con `pg_advisory_xact_lock`, a semejanza de `ayn_challenge_rate_limit`. Máximo N intents por `escrow_id` y por `client_ip_hash` cada 5 minutos.
- Ampliar los `check` de `ayn_notifications.kind` (`escrow_funded`, `escrow_released`, `escrow_disputed`, `escrow_resolved`) y de `ayn_audit_events.kind`.
- RPC `ayn_escrow_apply_sync(...)`: `security invoker` con `execute` solo para `service_role`. Hace la transición atómica de estado e inserta la notificación, como `ayn_confirm_payment`.

---

## 8. Endpoints del proxy y verificación del estado

### 8.1 `POST /api/escrow-action` `{ escrowId, action, signer, reason?, evidence? }`
1. Comprobaciones previas con `preflight` (mismo origen, ≤ 4 KB) y lectura de la fila con service role.
2. Autorización por acción:

| Acción | Sesión | Requisito |
| --- | --- | --- |
| `deploy` | anónimo | `status='draft'`, no expirado. `signer` pasa a ser el pagador si `payer_address` es nulo **o** coincide. `signer ≠ merchant_address` y distinto de las direcciones de AYNQORA. |
| `fund` | anónimo | `status='awaiting_funding'` y `signer = payer_address`. |
| `approve_release` | anónimo | `status in ('funded','delivered')` y `signer = payer_address`. |
| `dispute` | anónimo o JWT | `status in ('funded','delivered')`, `signer ∈ {payer, merchant}`, `reason` de 1 a 500 caracteres y escapado. |
| `deliver` | JWT del dueño | `signer = merchant_address` (billetera verificada) y `status='funded'`. |
| `resolve` / `withdraw` | JWT con `user.id ∈ AYNQORA_ARBITER_USER_IDS` | `signer = AYNQORA_ESCROW_RESOLVER_ADDRESS`. La suma de `distributions` es igual al saldo leído en el servidor. |

3. **El servidor construye el payload desde la BD y el entorno.** El cliente nunca envía roles, importe, activo ni receiver.
4. Llamada a TW. Se guarda `ayn_escrow_intents` con su `tx_hash` y, en los despliegues, `predicted_contract_id`.
5. Respuesta `{ intentId, unsignedXdr, txHash }`.

### 8.2 `POST /api/escrow-submit` `{ intentId, signedXdr }`
1. El intent existe, no ha caducado ni se ha usado, y se marca `submitted_at` de forma atómica (`PATCH … submitted_at=is.null`, igual que el desafío SEP-53).
2. `POST /stellar/send-transaction`. Se exige que el `txHash` devuelto sea **igual** a `intent.tx_hash`; si no, se rechaza y no se sincroniza.
   - Mejora de fase 2: decodificar el XDR en el servidor con `@stellar/stellar-sdk` y verificar el hash **antes** de enviarlo. Hoy el backend no tiene dependencias.
   - Mientras tanto, el navegador ya compara el hash antes de enviar, como hace `signReviewedAndSubmit`.
3. Con `STELLAR_TX_SUBMITTED_INDEXER_LAGGING` se responde `202` y el cliente sondea `/api/escrow-sync`.
4. Se registra en `ayn_escrow_events` y se ejecuta la sincronización.

### 8.3 Sincronización (`/api/escrow-sync` y al final del envío)
El servidor **no confía en el cliente ni en un único indicador**:
1. `GET /escrow/single-release/v2/{contractId}`, lectura directa del contrato. Para aceptar un contrato y vincularlo a la solicitud se valida que:
   - `engagementId = escrow.id`.
   - `trustline.address = USDC_ISSUER` y `symbol = 'USDC'`.
   - `amount = escrow.amount`.
   - `platformFee = platform_fee_pct`.
   - `roles.receiver = merchant_address` y `roles.serviceProviders = [merchant_address]`.
   - `roles.approvers = roles.releaseSigners = [payer_address]`.
   - `roles.platform` y `roles.admin` coinciden con el entorno, y `roles.disputeResolvers = [RESOLVER]`.
   - `milestones.length = 1` y `approvals.target = 1`.
   - Si algo no coincide, el contrato **se ignora** y la solicitud no avanza.
2. **Saldo:** se lee de `GET /escrows/{contractId}` o `/escrows/financial`, con forma **[a confirmar]**, porque la lectura en cadena siempre da `balance=0`. Para el fondeo también se verifica en **Horizon** (`/transactions/{fund_tx_hash}`): `successful`, cuenta de origen igual al pagador, y que el hash esté registrado en un intent `fund` de este escrow.
   - Fase 2: leer `balance(contractId)` del SAC de USDC mediante una simulación en Soroban RPC, sin depender del modelo de lectura de TW.
3. Se deriva el estado con `deriveStatus`, función pura con tabla de verdad probada:
   - `released` si `released` es verdadero.
   - `resolved` si `dispute.resolved` es verdadero.
   - `disputed` si `dispute.isDisputed` es verdadero.
   - `delivered` si saldo ≥ importe y el estado del hito es `completed`.
   - `funded` si saldo ≥ importe.
   - `awaiting_funding` en otro caso.
4. Transición atómica con la RPC `ayn_escrow_apply_sync`, que solo permite transiciones válidas (máquina de estados del §6.2) e inserta la notificación.

Varios contratos para la misma solicitud: si dos pagadores despliegan, se vincula **el primero que quede fondeado y validado** (`contract_id` es único). El otro escrow queda fuera de AYNQORA y su pagador tiene que disputar para recuperar los fondos. Esto se mitiga en la interfaz: tras el despliegue, `payer_address` queda fijado y la página pública deja de ofrecer "Fondear" a otras billeteras.

---

## 9. Dónde vive la API key de Trustless Work

- `TRUSTLESS_WORK_API_KEY`: variable de entorno **de servidor** en Vercel (Production y Preview por separado). Nunca se añade a `scripts/public-config.mjs` ni a `window.AYNQORA_CONFIG`.
  - Ampliar la guarda de `loadPublicConfig` para que **falle el build** si alguien intenta exponer una variable `TRUSTLESS_WORK_*`.
  - Nunca se escribe en logs ni en mensajes de error. Los errores de TW se traducen a mensajes genéricos más su `traceId`.
- `TRUSTLESS_WORK_BASE_URL=https://beta.api.trustlesswork.com`: el servidor acepta **solo** esta URL o la de v1 de Testnet, validada contra una lista de permitidas, nunca la Mainnet.
- Variables públicas que no son secretos, pero son configuración del servidor: `AYNQORA_ESCROW_PLATFORM_ADDRESS`, `AYNQORA_ESCROW_ADMIN_ADDRESS`, `AYNQORA_ESCROW_RESOLVER_ADDRESS`, `AYNQORA_ESCROW_PLATFORM_FEE_PCT=0` y `AYNQORA_ARBITER_USER_IDS`.
- Sin configuración completa, los endpoints responden `503` y fallan cerrados, igual que `serverConfig()`.
- Documentar las variables en `.env.example` sin valores y en `docs/SECURITY.md`.
- El límite de TW es de 60 peticiones por minuto **por key** **[observado]**, compartido por todos los usuarios de AYNQORA. Por eso hace falta un límite propio por escrow e IP (§7), además de reintentos con espera en `429`.

---

## 10. Cambios de UI (4 idiomas vía `i18n()` en `src/locale.js`)

1. **Comercio, `#/app/requests`:**
   - Selector "Tipo de cobro": *Cobro directo (SEP-7)* o **Cobro con garantía (escrow)**.
   - Con escrow: activo fijado en USDC, aviso de comisiones ("TW 0,3 %" **[a confirmar en v2]**, plataforma 0 %) y aviso de requisitos (trustline de USDC en la billetera del comercio).
   - La lista muestra el estado del escrow con etiquetas propias y, en el detalle, el `contractId` con enlace al explorador. Los botones dependen del estado: **"Marcar como entregado"** (con evidencia opcional: URL o número de guía, máximo 500 caracteres) y **"Disputar"**.
   - En el modo demo/explorar, la opción aparece **deshabilitada** con una explicación. No se simulan fondos.
2. **Página pública `#/escrow/<uuid>`:** ruta nueva en `routes.js`, que se renderiza en `src/escrow.js` reutilizando los estilos de `pay.js`.
   - Muestra comercio, verificación de la billetera, importe, concepto, estado y una explicación en tres pasos ("Tu dinero queda en un contrato; el comercio cobra cuando confirmes la entrega; si hay un problema, AYNQORA arbitra").
   - **"Fondear"**: conecta la billetera, comprueba la trustline y el saldo de USDC del pagador (hay botón "Habilitar USDC" si falta), y pide dos firmas guiadas (1/2 despliegue, 2/2 fondeo).
   - **"Confirmar entrega"**: una firma de aprobación y liberación, con advertencia de que **es irreversible**.
   - **"Disputar"**: motivo obligatorio y advertencia de que la disputa congela los fondos hasta que decida el árbitro.
   - La página sondea `/api/escrow-sync` cada 5 s mientras haya transacciones pendientes, como `createPayWatcher`.
3. **Panel de arbitraje:** mínimo, en fase 1 si se aprueba. Ruta `#/app/arbiter`, visible solo si el servidor confirma que el usuario es árbitro.
   - Lista los escrows `disputed` (vía endpoint de servidor) y ofrece tres opciones de resolución: reembolso total al pagador, pago total al comercio o reparto con importes.
   - El árbitro firma con la billetera resolver.
   - **Alternativa del MVP:** resolver desde el backoffice o dApp de TW, si su interfaz v2 lo permite **[a confirmar]**.

Todo texto nuevo pasa por `i18n()` en es/en/pt/fr, y `tests/i18n-keys.test.js` debe seguir pasando.

---

## 11. Modelo de amenazas y riesgos

| # | Amenaza o riesgo | Impacto | Mitigación |
| --- | --- | --- | --- |
| 1 | **Fuga de la API key** | Abuso de la cuota y del nombre de AYNQORA en TW | Solo en el servidor; build que falla si se publica; rotación desde el backoffice; nunca en logs. |
| 2 | **Poder del árbitro** (puede redirigir el saldo en disputa) | Robo o colusión | Billetera resolver dedicada y separada de platform/admin. En fase 2, varios resolvers. Registro de cada resolución en `ayn_escrow_events` y en cadena. Política de arbitraje publicada. |
| 3 | **Poder del admin** (`update` sustituye roles y receiver) | Cambiar el receiver o el approver tras fondear | Billetera fría que no se usa nunca. La sincronización **re-valida los roles cada vez** y marca el escrow como `tampered` y alerta si cambian. Confirmar con TW si `update` se bloquea con saldo **[a confirmar]**. |
| 4 | **Abuso de disputas** (el pagador recibe el producto y disputa) | Comercio sin cobrar | Evidencia del comercio con `newEvidence` en cadena; motivo obligatorio; plazo de respuesta. En fase 2, reputación y límite de disputas por dirección. |
| 5 | **Fondos atascados** (el pagador no confirma ni disputa) | El comercio no cobra nunca | Sin vencimiento en el contrato **[confirmado]**. Política: tras `delivery_deadline` (p. ej. 7 días después de `delivered`), el comercio puede disputar y el árbitro resuelve con la evidencia. En fase 2, recordatorios automáticos. |
| 6 | **Escrow falso enlazado** (otro despliega con roles distintos) | La interfaz muestra "fondeado" sin garantías reales | Validación estricta de roles, importe, activo y engagementId en el servidor antes de vincular (§8.3). El payload siempre lo construye el servidor. |
| 7 | **Estado escrito por el cliente** | Marcar como pagado sin pagar | Sin `update` en RLS; todas las transiciones vía `service_role` y la RPC; lectura en cadena como fuente de verdad. |
| 8 | **Sustitución del XDR** (la billetera firma algo distinto) | Firma de una operación no revisada | Comparación del hash firmado con `txHash` en el navegador y comparación del `txHash` enviado con el intent en el servidor. |
| 9 | **Endpoints anónimos** (pagador sin sesión) | Spam, agotar la cuota de TW | Límite por escrow e IP con trigger y advisory lock; intents de 10 minutos y un solo uso; comprobación de origen; validación estricta del cuerpo. |
| 10 | **Fallo o caída de TW** (beta sin SLA) | No se puede operar | Los fondos siguen en el contrato y no se pierden. La interfaz muestra "servicio de garantía no disponible". Mensajes con `traceId`. Plan B: v1 en `dev.api`. |
| 11 | **Reinicio de Testnet o archivado del estado** | Contratos borrados o `STELLAR_STATE_ARCHIVED` | Es Testnet: documentarlo; `extend-ttl` en fase 2; no grabar la demo justo antes de un reinicio anunciado. |
| 12 | **Comisiones no previstas** | El comercio recibe menos de lo esperado | Mostrar el neto estimado y confirmar la cifra v2 con TW. |
| 13 | **XSS por `reason` o `evidence`** | Inyección en el panel del comercio | Escapar siempre con `escapeHtml`; límites de longitud; las URLs de evidencia se muestran como texto, sin enlace automático en el MVP. |
| 14 | **Expectativa de custodia o regulación** | Mensaje engañoso en el pitch | Decir "contrato Soroban gestionado por Trustless Work; AYNQORA arbitra disputas" y no "AYNQORA no tiene poder sobre los fondos". Solo Testnet. |

---

## 12. Alcance: MVP del hackatón y fase 2

**MVP (antes del 20 de diciembre):**
- Single-release, un hito, solo USDC de Testnet, `platformFee=0`, API v2 beta.
- Flujo feliz completo: crear, fondear (2 firmas), marcar entregado, confirmar y liberar.
- Disputa y resolución por el árbitro (panel mínimo o backoffice de TW).
- Migración, 3 endpoints, página pública `#/escrow/<uuid>`, estados en el panel del comercio, i18n en 4 idiomas, pruebas unitarias y de API con simulaciones, y una prueba E2E manual grabada con hashes reales.

**Fase 2:**
- Verificación del XDR en servidor con stellar-sdk y saldo leído directamente del SAC.
- Cron de sincronización en Vercel, expiración automática y recordatorios.
- Varios hitos (multi-release), varios resolvers y comisión de plataforma real.
- `extend-ttl`, GraphQL y eventos de TW para recibir notificaciones en lugar de sondear.
- Reputación y antiabuso de disputas, Mainnet con revisión legal y auditoría.

---

## 13. Tareas, esfuerzo y asignación

| # | Tarea | Modelo | Esfuerzo | Depende de |
| --- | --- | --- | --- | --- |
| H0 | Obtener la API key v2 (beta), crear las billeteras platform/admin y resolver en Testnet con XLM y trustline de USDC, configurar las variables en Vercel | **Humano** | 1 h | aprobación |
| T1 | `api/_lib/trustless-work.js` (cliente `fetch`, mapeo de Problem Details, lista de URLs permitidas) y pruebas con `fetch` simulado | Sonnet | 3 h | — |
| T2 | `api/_lib/escrow-rules.js`: payloads, autorización, `validateOnchainEscrow` y `deriveStatus` con tabla de verdad; pruebas exhaustivas | Sonnet | 4 h | — |
| T3 | Migración `escrow.sql` (tablas, RLS, `ayn_public_escrow`, trigger de límite, RPC `apply_sync`), revisada con database-reviewer, **sin aplicar** | Sonnet | 3 h | — |
| T4 | `api/escrow-action.js` y su entrada en `vercel.json` (maxDuration) | Sonnet | 3 h | T1, T2, T3 |
| T5 | `api/escrow-submit.js` + `api/escrow-sync.js` (intents de un solo uso, envío, sincronización); pruebas | Sonnet | 4 h | T4 |
| T6 | `src/escrow.js`: pedir XDR, firmar con wallet-kit, comparar hash, enviar y sondear; pruebas con simulaciones | Sonnet | 3 h | T4 |
| T7 | UI del comercio (selector, estados, entregar, disputar) y página `#/escrow/<uuid>` | Sonnet | 5 h | T6 |
| T8 | Panel de arbitraje mínimo, si se aprueba | Sonnet | 3 h | T5 |
| T9 | Cadenas i18n es/en/pt/fr y prueba de claves | Haiku | 1,5 h | T7 |
| T10 | Documentación: `SECURITY.md`, `README`, `.env.example`, `HACKATHON.md` (evidencias) | Haiku | 1 h | T5 |
| T11 | E2E de Playwright con la API simulada (estados y botones de la página pública) | Haiku | 2 h | T7 |
| T12 | Revisión de seguridad (security-reviewer) y de código | Sonnet | 2 h | T4–T8 |
| T13 | Aplicar la migración en Supabase, E2E manual real en Testnet y grabación | **Humano** + Sonnet | 3 h | todo |

**Total estimado: unas 38 h** (unas 33 h de agentes y 4 h humanas). T1, T2 y T3 pueden ir en paralelo. Ruta crítica: T2 → T4 → T5 → T6 → T7 → T13.

---

## 14. Preguntas abiertas para el equipo

1. ¿**v2 beta** (recomendada: roles plurales, aprobación y liberación en una firma, Problem Details, nueva línea de TW) o **v1 estable** (`dev.api`)? El riesgo de la v2 es que es beta y no tiene SLA.
2. ¿Aceptamos que **el pagador despliegue y fondee** (2 firmas y más XLM de comisión) o preferimos que despliegue el comercio (flujo asíncrono)?
3. ¿Quién custodia las billeteras **admin** y **árbitro**? ¿Una persona por billetera? ¿Qué política de arbitraje publicamos (plazos, evidencias, reparto)?
4. ¿**Panel de arbitraje propio** en el MVP o resolución manual desde el backoffice de TW?
5. ¿`platformFee` = 0 % en el hackatón? ¿Algún modelo de ingresos que mostrar a los jueces?
6. ¿**Solo USDC**? Con XLM no habría precio estable y el soporte por SAC está sin confirmar.
7. ¿Plazo de confirmación sugerido tras "entregado" (7 días)? ¿Lo mostramos solo como informativo?
8. ¿Podemos pedir a los mentores o jueces de Trustless Work que confirmen los puntos **[a confirmar]** de la §15? Sería lo más rápido.

---

## 15. Lo que NO se pudo confirmar

- Estabilidad, SLA y fecha de Mainnet de la API v2. Solo se documenta en Testnet y como beta.
- Si la API key generada en `backoffice.trustlesswork.com` sirve para `beta.api` o solo para v1. Tampoco se conocen la caducidad por defecto ni los roles de la key.
- Los límites de peticiones v2 no están documentados. Las cabeceras indican 60 por minuto por key y 600 por minuto por IP; v1 documenta 50 por minuto.
- La comisión de protocolo en v2. El 0,3 % sale de la documentación v1, y no está claro si también se descuenta al resolver disputas.
- Si `update` del admin está bloqueado cuando el escrow tiene saldo o está en disputa. El código fuente público dice que sí (ver §0.1), pero falta confirmar que es lo desplegado. Hasta entonces, solo Testnet.
- ~~Contradicción sobre si `admin` y `platform` pueden ser la misma dirección.~~ Resuelto (§0): no pueden; el servidor exige tres direcciones distintas.
- La existencia real de `GET /escrow/single-release/v2/escrow-balances` (401 ambiguo, ver §0).
- La forma exacta de la respuesta de `GET /escrows/{contractId}` y `GET /escrows/financial`, que se necesitan para el saldo.
- Si `fund` exige el importe exacto o admite depósitos parciales o excesivos.
- Si `send-transaction` espera la confirmación del ledger antes de responder (devuelve `ledger`, pero no lo garantiza explícitamente).
- El tamaño mínimo de `serviceProviders`/`approvers` (marcados como obligatorios; se supone ≥ 1).
- El soporte de XLM mediante el SAC nativo como `trustline.contractId`.
- El cuerpo de `extend-ttl` y el TTL por defecto de los escrows.
- Si el backoffice o dApp de TW permite resolver disputas de escrows v2.
- El coste exacto en XLM de desplegar un escrow en Testnet, necesario para avisar al pagador.

---

## 16. Guía de prueba manual (Testnet)

**Preparación:**
1. Aplicar la migración en un proyecto de Supabase de pruebas y configurar las variables de §9 en un despliegue *Preview*.
2. Crear 4 billeteras de Testnet: **Comercio**, **Pagador**, **Árbitro** y **AYNQORA platform/admin**.
3. Fondear las 4 con Friendbot (lab.stellar.org). Añadir trustline de USDC al Comercio y al Pagador, y obtener USDC para el Pagador en faucet.circle.com (Stellar).
4. El Comercio inicia sesión, vincula y **verifica** su billetera (SEP-53) y habilita USDC.

**Camino feliz:**
1. El Comercio crea un "Cobro con garantía" de 5 USDC con el concepto "Pedido 001". Esperado: `draft` y enlace `#/escrow/<uuid>`.
2. En otro navegador o perfil (sin sesión), el Pagador abre el enlace, pulsa "Fondear" y firma 1/2. Esperado: `awaiting_funding` y `contractId` visible.
3. El Pagador firma 2/2. Esperado: `funded`. En stellar.expert (testnet), el contrato tiene 5 USDC y el hash de fondeo es exitoso.
4. El Comercio pulsa "Marcar como entregado" con la evidencia "guía 123". Esperado: `delivered`.
5. El Pagador pulsa "Confirmar entrega" y firma. Esperado: `released`. El Comercio recibe 5 USDC menos las comisiones (anotar el neto real para resolver la duda del 0,3 %).

**Disputa:**
1. Repetir hasta `funded`.
2. El Pagador pulsa "Disputar" con un motivo. Esperado: `disputed`; "Confirmar entrega" deshabilitado; un intento directo de liberar falla en cadena.
3. El Árbitro resuelve con el reparto 3 USDC al Pagador y 2 USDC al Comercio. Esperado: `resolved` y saldos coherentes en el explorador.

**Negativas (cada una debe fallar con un mensaje claro y sin cambiar el estado):**
- Otra billetera intenta "Fondear" o "Confirmar" un escrow con pagador ya fijado → 403.
- Se envía un `signedXdr` de otra transacción o un intent caducado o reutilizado → rechazo.
- Se edita el estado desde la consola del navegador con la clave publicable → la RLS lo impide.
- Se intenta fondear una solicitud `cancelled` o expirada → 409.
- 30 peticiones rápidas al endpoint anónimo → 429.
- Sin `TRUSTLESS_WORK_API_KEY` → 503 y ninguna fuga en la respuesta.
- Con DevTools abierto: la API key de TW **no aparece** en ninguna petición, bundle ni `AYNQORA_CONFIG`.
- La interfaz se ve en es/en/pt/fr y a 320 px de ancho sin desbordes.

**Evidencias para el hackatón:** capturas de cada estado con su hash en stellar.expert, el `contractId` y un vídeo de 2 a 3 minutos (ver `docs/HACKATHON.md`). **No grabar flujos simulados como reales.**
