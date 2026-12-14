> **Nota (actualización):** este documento es el análisis y plan original. El estado final del trabajo está en el PR #1; varias tareas ya están hechas. El sistema de traducción real es `i18n(frase_en_español, locale)`, no `t('clave')`.

# AYNQORA: evaluación como juez de Build Your Bridge 2026

**Fecha:** 10 de diciembre de 2026 · **Versión evaluada:** v0.6 (`main`, último commit `ci: gate Vercel deployment…`)
**Plazo de entrega:** 20 de diciembre de 2026 (quedan **10 días**). Jurado del 21 al 29 de diciembre. Demo Day el 30.

> **Método.** Leí el código completo de `src/`, `api/`, `supabase/` y `tests/`, además de toda la documentación. Ejecuté `npm run check`, `npm test` (42/42 pasan) y `npm run build` (OK).
> **No** probé la app en producción ni hice pagos reales. Las reglas del hackatón salen de la página pública de Rise In. La página de Stellar Passport no cargó contenido, así que conviene revisarla a mano.

---

## 0. Resumen

AYNQORA tiene una base técnica **mejor que la media** de un hackatón:
- Base de datos con RLS bien pensada.
- Verificación de pagos en el servidor.
- Firma no custodial, con comprobación de que el hash firmado coincide con el hash revisado.
- Headers de seguridad y CI que bloquea el despliegue si fallan los tests.

Como juez, sin embargo, vería **tres problemas que pueden costar el podio**:

1. **No usa Soroban ni a ningún sponsor.** El hackatón es "Build on Stellar **and Soroban**", con apoyo de **Trustless Work** y **Reflector**, y hay jueces de Trustless Work. Hoy AYNQORA usa solo pagos clásicos en XLM.
2. **El flujo estrella no está demostrado de punta a punta.** Ningún pago real entre dos usuarios se ha verificado. Los tests son todos con mocks.
3. **Pagar con QR desde el móvil no funciona en la práctica.** Para firmar hace falta la extensión de navegador Varial, que solo existe en escritorio. El caso de uso, un comerciante que cobra con QR en LATAM, es 100 % móvil.

**Nota estimada hoy: 6/10.** Con los cambios de prioridad P0 y P1 de este documento puede subir a **8,5–9/10**.

---

## 1. Requisitos del hackatón (lo que descalifica)

| Requisito (Rise In) | Estado | Acción |
|---|---|---|
| **Cada miembro** tiene perfil de builder en Stellar Passport con GitHub conectado. *Si falta uno, el equipo queda descalificado automáticamente.* | ❓ Sin verificar | **P0, hoy.** Que cada integrante lo confirme con una captura |
| Repo público y vinculado en Stellar Passport | Repo público ✅. Vinculación ❓ | Vincularlo en Passport |
| README que explique qué hace, cómo correrlo y **qué herramientas de Stellar usa** | Parcial | Añadir una sección "Stellar tools used": Horizon, SEP-7, Friendbot, Freighter/Varial, stellar-sdk y, más adelante, Soroban, Reflector y Trustless Work |
| Demo funcional | Desplegado, pero sin un pago E2E probado | Ver P0-2 |
| "Un problema real para usuarios reales" | Solo hay una narrativa | Añadir 2–3 mini entrevistas o testimonios de comerciantes en la sección de problema del README |

**Premios:**
- Track Build Your Bridge: $1.100 en total (600 / 300 / 200).
- Track "Stellar Payments with Fystack & Gaian": $400 (250 / 150).

El track de Fystack/Gaian tiene **menos competencia**, pero exige integrar a esos proveedores. Revisa sus requisitos en el dashboard de Passport.

---

## 2. Qué puede fallar (bugs y riesgos funcionales)

Ordenados por impacto en la demo.

### 2.1 Críticos para la demo

1. **Pago móvil imposible con Varial.**
   - Afecta a `src/wallet.js`, que solo soporta `globalThis.freighterApi`, una API inyectada por la extensión.
   - Si el juez escanea el QR desde su teléfono con AYNQORA, no puede firmar.
   - El QR SEP-7 sí podría abrirse en apps como LOBSTR, pero no está probado y LOBSTR apenas soporta Testnet.
   - **Solución:** usar **Stellar Wallets Kit** (Freighter, xBull, Albedo, LOBSTR vía WalletConnect, Hana…) o **passkeys** con smart wallets de Soroban (ver §5).
2. **El saldo comprobado no descuenta la reserva mínima** (`src/wallet.js:47`).
   - El código compara `balance >= amount`, pero Stellar exige 1 XLM de reserva base, 0,5 XLM por cada entrada y la comisión.
   - Si alguien con 10 000 XLM de Friendbot intenta enviar 10 000, Horizon devuelve `op_underfunded` y el usuario ve el mensaje genérico "La red no confirmó la transferencia".
   - **Solución:** calcular el saldo disponible como `balance − (2 + subentries) × 0.5 − fee` y traducir los `result_codes` de Horizon a mensajes claros.
3. **No se puede pagar a una cuenta nueva.**
   - `sendTestnetPayment` rechaza el pago si el destino no existe (`wallet.js:39`).
   - En una remesa, el destinatario suele ser nuevo.
   - **Solución:** si el destino da 404 y el monto es ≥ 1 XLM, usar `createAccount` en lugar de `payment`.
4. **El comerciante no se entera del pago por sí solo.**
   - `checkRequest` solo se ejecuta cuando alguien pulsa "Verificar" (`app.js:479`).
   - En la demo el comerciante tiene que pulsar un botón, lo que queda mal.
   - **Solución:** abrir un **stream SSE de Horizon** (`/accounts/{addr}/payments?cursor=now`) mientras haya solicitudes pendientes. Al detectar un pago con el memo correcto, llamar automáticamente a `verify-payment` y mostrar confirmación visual y sonora.
5. **Las solicitudes nunca caducan en la interfaz.**
   - `expires_at` existe en la base de datos, pero la UI no lo muestra ni lo usa.
   - El estado `cancelled` no se puede alcanzar: no hay política `UPDATE` sobre `ayn_payment_requests`.
   - Una solicitud vencida sigue apareciendo como "Pendiente" para siempre.

### 2.2 Bugs reales encontrados en el código

6. **Montos con decimales muy pequeños nunca se verifican** (`supabase/functions/verify-payment/index.ts:61`).
   - PostgREST devuelve `numeric` como número de JavaScript, así que `String(0.0000001)` da `"1e-7"`, `units()` devuelve `null` y la comparación falla.
   - Además, importes grandes con 7 decimales pierden precisión como `float`.
   - **Solución:** seleccionar `amount::text` mediante una vista o RPC, o castear en el `select` (`amount::text`).
   - El mismo problema existe en `src/data.js:6` (`String(row.amount)`).
7. **El constraint de idioma no coincide con la app.**
   - `ayn_profiles.language` solo admite `('es','en')`, mientras la UI ofrece `pt` y `fr`.
   - Hoy no falla porque **la tabla `ayn_profiles` no se usa** desde el frontend.
8. **Hay tablas que nadie lee.**
   - `ayn_notifications`, `ayn_confirmed_payments` y `ayn_profiles` existen y se escriben, pero la UI nunca las consulta.
   - El juez que lea el SQL verá funcionalidad "a medias". **Úsalas** (centro de notificaciones e historial de cobros confirmados) o elimínalas.
9. **El tipo de auditoría `verify_failed` nunca se escribe.**
   - La Edge Function solo registra `verify_request` y `verify_success`. No queda traza de intentos fallidos, que son justo los que interesan.
10. **Solo se reconocen operaciones `payment`** (`verify-payment/index.ts:61`).
    - Un pago hecho con `path_payment_strict_receive` (remesa con conversión) o con `createAccount` nunca se verifica. Ver §4 sobre remesas.
11. **Los formatos de fecha y número están fijos en `es-BO`** (`utils.js:38,45`), sea cual sea el idioma elegido.
12. **La internacionalización está incompleta.**
    - `app.js` tiene unas **114 cadenas en español escritas directamente** frente a solo 18 llamadas a `t()`.
    - Al cambiar a inglés, la mayoría de la UI sigue en español.
    - Los mensajes del servidor (Edge Function y `/api/fund-testnet`) también están solo en español y sin tildes.
13. **El modo "explore" puede confundir al juez.**
    - En `src/demo-store.js` un pago verificado en local se marca "paid" en `localStorage`.
    - La UI debe dejar muy claro que es local. Hoy solo lo dice un toast.

### 2.3 Riesgos operativos

14. **Dependencia de servicios gratuitos sin plan B.**
    - Friendbot suele dar 429 y caerse.
    - Supabase Free pausa el proyecto tras 7 días sin actividad.
    - Horizon Testnet se **resetea** periódicamente: SDF lo resetea aproximadamente cada trimestre y entonces se borran todas las cuentas.
    - **Prepara antes de la demo:** cuentas fondeadas de respaldo, un vídeo grabado y, para Friendbot, el fallback de Stellar Laboratory.
15. **Las librerías se cargan desde CDN en tiempo de ejecución** (`esm.sh`, `unpkg`, `jsdelivr`). Si un CDN falla durante la demo, se rompe el envío o el login.
16. **`npm run dev` no sirve `/api/fund-testnet`.** Solo se puede probar en Vercel, lo que ralentiza el desarrollo del equipo.
17. **El código tiene poca mantenibilidad.**
    - `src/app.js` tiene 723 líneas con templates HTML en una sola línea de más de 500 caracteres y estilos inline (`style="border:1px solid…"`).
    - Es difícil de revisar y de dividir entre varias personas.

---

## 3. Seguridad: qué falta

**Bien resuelto:**
- RLS por propietario.
- `revoke` a `anon`.
- RPC de confirmación solo accesible con `service_role`.
- Hash de transacción único.
- Comprobación de que el XDR firmado coincide con el revisado.
- Validación estricta de SEP-7.
- CSP, HSTS, `X-Frame-Options` y `nosniff`.
- Validación de que la clave pública de Supabase no sea secreta.
- Las Actions están fijadas por SHA.

| # | Riesgo | Severidad | Detalle y solución |
|---|---|---|---|
| S1 | **No se prueba la propiedad de la billetera** | Alta | Cualquiera puede vincular *cualquier* dirección G… y crear cobros "a nombre" de esa cuenta. Combinado con el nombre de comercio, permite phishing: "Tienda X" muestra un QR cuya dirección es del atacante. **Solución:** exigir una firma (Freighter `signMessage` / SEP-53, o un challenge SEP-10) antes de guardar la billetera, y añadir la columna `verified_at` |
| S2 | **QR SEP-7 sin `origin_domain` ni `signature`** | Media | SEP-7 permite firmar la URI con la clave del `stellar.toml` del dominio. Hoy el pagador no puede saber si el QR lo emitió AYNQORA. **Solución:** publicar `/.well-known/stellar.toml` con `URI_REQUEST_SIGNING_KEY` y firmar las URIs en el servidor |
| S3 | **Abuso de Friendbot** | Media | `/api/fund-testnet` no tiene límite de uso por usuario ni por IP. Un usuario puede insertar N billeteras (no hay límite en `ayn_wallets`) y fondear todas. **Solución:** máximo 3 billeteras por usuario (trigger o constraint) y límite en el endpoint, por ejemplo con tabla de auditoría como en `verify-payment` o con Vercel KV/Upstash |
| S4 | **CORS `*` en `verify-payment`** | Baja/Media | Lo mitiga el JWT, pero conviene restringir a `https://aynqora.vercel.app` y a los orígenes de preview |
| S5 | **Scripts de CDN sin SRI** e import dinámico desde `esm.sh` | Media | Es un riesgo de cadena de suministro en una app que **firma transacciones**. **Solución:** añadir `integrity=` y `crossorigin` a los `<script>`, o mejor, empaquetar las dependencias en local (esbuild/Vite) y quitar los CDN del CSP |
| S6 | **CSP con `'unsafe-inline'` en estilos** | Baja | Hay estilos inline en los templates. Se resuelve moviéndolos a clases |
| S7 | **Límite de uso de `verify-payment` frágil** | Baja | La función hace un count seguido de un insert, que no es atómico. Además ignora el error del insert, así que en ráfaga se puede pasar de 8/min. Aceptable para un hackatón |
| S8 | **Sin comprobación de contraseñas filtradas ni CAPTCHA en el registro** | Baja | Activar en Supabase **Leaked password protection** y **CAPTCHA (Turnstile)**. Así es más difícil crear cuentas masivas para abusar de Friendbot |
| S9 | **Sin monitorización** | Baja | No hay Sentry ni logs estructurados. Si algo falla en la demo, no hay forma de diagnosticarlo |
| S10 | **No hay tests de RLS ni de la Edge Function** | Media | Las afirmaciones de seguridad del README no se pueden probar. **Solución:** tests con dos usuarios contra un Supabase local (`supabase start`) y tests Deno para `verify-payment` |
| S11 | **Política `UPDATE` de billeteras demasiado amplia** | Baja | Un grant de columna limita el update a `label`, así que hoy es seguro. Si alguien añade columnas, el `with check` no restringe `public_key`. Documentarlo |

---

## 4. Funciones que hay que añadir sí o sí

### P0: sin esto no conviene presentar (días 1–3)

- **P0-1. Perfiles de Stellar Passport** y repo vinculado (§1).
- **P0-2. Prueba E2E real grabada.**
  - Dos usuarios, una billetera fondeada, una solicitud creada, el QR escaneado, la firma, la confirmación automática y el hash visible en stellar.expert.
  - Guardar en `docs/` los hashes y las capturas.
- **P0-3. Detección automática del pago** (stream de Horizon y llamada automática a `verify-payment`) (§2.1-4).
- **P0-4. Soporte de USDC en Testnet.**
  - Ningún comerciante quiere cobrar en un activo volátil.
  - Incluye: trustline (`changeTrust`) en un clic, solicitudes en USDC y un selector de activo.
  - Toda la infraestructura (`asset_code`/`asset_issuer`) ya existe en la base de datos y en la Edge Function. Falta la UI y quitar el bloqueo "solo XLM" en `qr.js:19`, `demo-store.js` y `stellar.js:64`.
- **P0-5. Saldo disponible con reserva** y errores de Horizon legibles (§2.1-2).

### P1: lo que da puntos frente a otros equipos (días 3–7)

- **P1-1. Precio en moneda local con el oráculo Reflector (sponsor).**
  - El comerciante cobra "50 Bs" o "7 USD" y AYNQORA calcula el XLM/USDC equivalente con el precio de Reflector (contrato Soroban).
  - Usa a un sponsor, añade Soroban (lectura) y resuelve un problema real.
- **P1-2. Página pública de pago `https://aynqora.vercel.app/#/pay/<id>`.**
  - Hoy el enlace es `web+stellar:`, que no es clicable en WhatsApp.
  - La página mostraría el comercio, el monto, el QR, un botón "Pagar con mi billetera" y el estado en vivo.
  - Necesita una RPC `security definer` que exponga solo los campos públicos de la solicitud.
  - **Es la función que más impresiona en una demo.**
- **P1-3. Stellar Wallets Kit** para soportar varias billeteras, incluida la móvil vía WalletConnect (§2.1-1).
- **P1-4. Prueba de propiedad de la billetera** (S1).
- **P1-5. Escrow con Trustless Work (sponsor y jueces).**
  - Para pedidos con entrega, por ejemplo una remesa para compras o un pedido a distancia: el pagador deposita en escrow (contrato Soroban vía la API de Trustless Work) y el comerciante cobra cuando se marca como entregado.
  - Es el diferencial más fuerte ante el jurado. Ver §6.
- **P1-6. Remesas reales.**
  - Usar `pathPaymentStrictReceive`: el emisor paga en XLM y el comerciante recibe USDC.
  - Es justo el "bridge" del nombre del hackatón y usa el DEX nativo de Stellar.
  - Requiere actualizar `verify-payment` para aceptar `path_payment_strict_receive` (§2.2-10).

### P2: pulido (días 7–9)

- Recibo compartible: imagen o PDF con el hash y un enlace a stellar.expert.
- Centro de notificaciones usando `ayn_notifications`, que ya existe.
- Caducidad visible y cancelación de solicitudes.
- Exportar a CSV para la conciliación del comercio.
- Panel del comercio con totales del día, ticket medio y un gráfico simple.

---

## 5. Frontend: qué se puede simplificar

1. **Onboarding guiado en 3 pasos** tras registrarse: ① conectar o crear billetera → ② activar con Friendbot y crear la trustline USDC → ③ crear el primer cobro. Hoy el usuario tiene que descubrir el orden por su cuenta.
2. **Modo "Cobrar" (POS)** en un solo pantallazo:
   - Teclado numérico grande, botón "Generar QR" y QR a pantalla completa para enseñarlo al cliente.
   - Al detectar el pago, animación de check y sonido.
   - Se acabaría pegar hashes a mano.
3. **Quitar "pegar hash" como camino principal.** Debe ser un plan B escondido en "¿Problemas?".
4. **Lenguaje para no cripto-nativos.**
   - Usar "Referencia" en vez de "memo", "Cuenta" en vez de "dirección G…" y "Activar cuenta de prueba" en vez de "Friendbot".
   - Los jueces valoran la UX para usuarios reales de LATAM.
5. **Etiqueta "TESTNET" persistente** en el header, para que nadie piense que maneja dinero real. Ya está en el texto; hay que hacerla visual y constante.
6. **Estados de carga y error consistentes.** Hoy casi todo va por `notify()` en un toast. Los errores de firma o envío deberían verse dentro del formulario.
7. **Dividir `app.js` por vistas** (`views/landing.js`, `views/requests.js`, …) con un pequeño helper `html`. Así el equipo puede trabajar en paralelo sin conflictos de merge.
8. **Terminar la internacionalización** (§2.2-12) y formatear con el locale activo.
9. **PWA (manifest e instalable)** para que el comerciante la tenga "como app" en el móvil. Cuesta poco y luce en la demo.
10. **Accesibilidad:** el foco tras cada navegación, `aria-live` en los estados de pago y contraste del dorado sobre blanco.

---

## 6. Qué sponsor elegir

| Opción | Encaje con AYNQORA | Esfuerzo | Puntos ante el jurado | Recomendación |
|---|---|---|---|---|
| **Trustless Work** (escrow en Soroban) | Alto: pagos con garantía para comercio a distancia y remesas para compras | Medio (tiene API REST y SDK, testnet) | **Muy alto**: hay **jueces de Trustless Work** | ✅ **Principal** |
| **Reflector** (oráculo de precios Soroban) | Alto: precios en BOB/USD → XLM/USDC | Bajo (lectura de contrato) | Alto: usa a un sponsor y añade Soroban | ✅ **Complementario** |
| **Fystack & Gaian** (track de $400) | Medio: depende de lo que ofrezcan (infraestructura de billeteras o rampas) | Desconocido | Track con menos competidores | ⚠️ Solo si el equipo tiene capacidad sobrante y la integración resulta trivial. Verificar requisitos en Passport |

**Estrategia recomendada:** competir en **Payments & Remittances** con la narrativa *"AYNQORA: cobros y remesas con garantía para comercios de LATAM, con precios en moneda local"*:
- **Reflector** fija el precio en bolivianos o dólares.
- **Trustless Work** retiene el pago en escrow hasta la entrega (opcional por cobro).
- **USDC y path payments** hacen el puente de remesa.

Esto convierte un "QR de pagos en XLM" (hay decenas) en un producto con identidad propia y Soroban real.

---

## 7. Nota estimada por criterio

Rise In no publica pesos, así que esta es una rúbrica típica de los hackatones de Stellar.

| Criterio | Hoy | Con P0+P1 |
|---|---|---|
| Uso de Stellar/Soroban | 5/10 (solo clásico, sin Soroban) | 9/10 |
| Demo funcional | 5/10 (sin E2E probado y sin móvil) | 9/10 |
| Problema real e impacto | 6/10 | 8/10 (USDC, moneda local, escrow) |
| Calidad técnica y seguridad | 8/10 | 9/10 |
| UX/diseño | 6/10 | 8,5/10 |
| README y presentación | 7/10 | 9/10 |

---

## 8. Plan de 10 días (sugerido)

| Día | Tarea |
|---|---|
| 10–11 dic | P0-1 Passport · P0-5 reserva y errores · P0-4 USDC · corregir bugs §2.2-6, 7 y 9 |
| 12–13 dic | P0-3 detección automática · P1-2 página pública de pago · P0-2 primera prueba E2E |
| 14–15 dic | P1-1 Reflector · P1-3 Wallets Kit · P1-4 prueba de propiedad |
| 16–18 dic | P1-5 Trustless Work · P1-6 path payments (si hay tiempo) · S3, S5 y S8 |
| 19 dic | Congelar funcionalidad. QA móvil y escritorio, i18n, README, vídeo y capturas con hashes reales |
| 20 dic | Entrega, con margen ante un posible reset de Testnet o caída de Friendbot |

---

## 9. Cómo desarrollar esto con modelos más baratos (Sonnet / Haiku) y `/goal`

### 9.1 Reglas generales

- **Nunca trabajes directamente en `main`.** Vercel despliega `main` a producción. Usa una rama por tarea (`feat/usdc`, `fix/reserve`…) y un PR.
- Elige el modelo con `/model sonnet` o `/model haiku` antes de lanzar la tarea.
- Usa `/goal` para fijar el objetivo y el criterio de "terminado". El agente sigue trabajando hasta cumplirlo.
  > Comprueba con `/help` que tu versión de Claude Code incluye `/goal`. Si no aparece, pega el mismo texto como mensaje normal: los objetivos están redactados para funcionar igual.
- **El criterio de terminado de toda tarea** es que `npm run check && npm test && npm run build` pasen y que haya **tests nuevos** que cubran el cambio.
- **Prohibido en todas las tareas:** tocar secretos, aplicar migraciones o desplegar funciones en el Supabase de producción (`miekgftdsorknihtrnoa`), hacer push a `main` o hacer merge. Las migraciones se crean como archivo nuevo en `supabase/migrations/`, y una persona las aplica.
- Una tarea por sesión. Haz `/clear` entre tareas para no pagar contexto acumulado.
- **Qué modelo para qué:**
  - **Haiku:** cambios mecánicos (traducciones, textos, SRI, constraints, documentación).
  - **Sonnet:** funcionalidades.
  - **Opus**, o Sonnet seguido de una revisión con Opus: lo que toca dinero o seguridad (`verify-payment`, RLS, escrow).

### 9.2 Tareas listas para copiar

Cada bloque es un `/goal`. Cópialo tal cual dentro de `/Users/samisupp/Documents/AYNQORA`.

#### H1 · Haiku: corregir constraint de idioma y formato por locale
```
/goal En una rama nueva fix/locale: (1) crea supabase/migrations/<timestamp>_profiles_language.sql que cambie el check de ayn_profiles.language a ('es','en','pt','fr'); (2) en src/utils.js haz que formatAmount y formatDate acepten el locale activo de src/locale.js (es-BO, en-US, pt-BR, fr-FR) en vez de 'es-BO' fijo, actualizando las llamadas en src/app.js; (3) añade tests en tests/. Terminado cuando npm run check, npm test y npm run build pasen. No apliques la migración ni hagas push a main.
```

#### H2 · Haiku: internacionalización completa
```
/goal En la rama feat/i18n-complete: mueve todas las cadenas visibles en español escritas directamente en src/app.js a src/locale.js con entradas en el sistema real de traducción (`i18n(frase_en_español, locale)` con `TRANSLATION_ENTRIES` en src/locale.js y src/locale-extra.js; no existe `t('clave')`) y traducciones es/en/pt/fr. No cambies lógica ni estilos. Añade un test que recorra todas las claves y falle si alguna falta en algún idioma. Terminado cuando no queden textos de UI en español fuera de locale.js (verificar con grep de palabras comunes como "Solicitud", "Pago", "billetera") y check/test/build pasen.
```

#### H3 · Haiku: SRI en scripts de CDN
```
/goal En la rama chore/sri: añade atributos integrity (sha384) y crossorigin="anonymous" a cada <script> de CDN en index.html, calculando los hashes con curl + openssl de las URLs exactas fijadas. Documenta el procedimiento en docs/SECURITY.md. Terminado cuando build pase y el HTML generado en dist/ conserve los atributos.
```

#### S1 · Sonnet: saldo disponible con reserva y errores de Horizon
```
/goal En la rama fix/reserve-errors: en src/wallet.js calcula el saldo disponible XLM = balance - (2 + subentry_count) * 0.5 - fee y úsalo para validar el envío; si el destino no existe y el activo es XLM y monto >= 1, usa Operation.createAccount en lugar de payment; traduce result_codes de Horizon (op_underfunded, op_no_destination, op_no_trust, tx_bad_seq, tx_insufficient_fee) a mensajes claros vía locale.js. Añade tests con mocks en tests/stellar-transfer.test.js para cada caso. Terminado cuando check/test/build pasen.
```

#### S2 · Sonnet: soporte USDC en Testnet
```
/goal En la rama feat/usdc: permite solicitudes y envíos en USDC de Testnet (emisor de Circle en testnet, defínelo como constante en src/utils.js). Incluye: selector de activo XLM/USDC al crear solicitud; botón "Habilitar USDC" que crea la trustline con Operation.changeTrust firmada en la billetera; quitar el bloqueo "solo XLM" en src/qr.js, src/demo-store.js y verifyTestnetPayment en src/stellar.js; mostrar saldo USDC. La Edge Function ya soporta asset_code/asset_issuer: no la cambies. Tests para parseo SEP-7 con USDC, creación de solicitud y verificación. Terminado cuando check/test/build pasen.
```

#### S3 · Sonnet: detección automática del pago
```
/goal En la rama feat/auto-detect: cuando el usuario autenticado tenga solicitudes pendientes no vencidas, abre un EventSource a Horizon Testnet /accounts/{wallet}/payments?cursor=now (uno por billetera, cerrarlo al salir de la vista o cerrar sesión). Al llegar un pago cuyo memo y monto coincidan con una solicitud, llama automáticamente a store.verifyRequest(id, hash) y muestra confirmación visual destacada. Muestra también la caducidad (expires_at) y marca visualmente las vencidas. Implementa la lógica en un módulo nuevo src/payment-watcher.js con tests (EventSource mockeado). Terminado cuando check/test/build pasen y "npm run check" incluya el nuevo archivo.
```

#### S4 · Sonnet: página pública de pago
```
/goal En la rama feat/public-pay-page: crea la ruta pública #/pay/<uuid>. Crea una migración nueva con una función SQL security definer ayn_public_request(p_id uuid) que devuelva solo: business_name, amount (como text), asset_code, asset_issuer, memo, concept, status, expires_at, wallet_address; grant execute a anon y authenticated. La vista muestra comercio, monto, QR SEP-7, botón para pagar con la billetera conectada, enlace para copiar y estado en vivo (reusar src/payment-watcher.js si existe). Añade botón "Compartir enlace" (navigator.share con fallback a copiar) en cada solicitud. Actualiza src/routes.js y sus tests. No apliques la migración. Terminado cuando check/test/build pasen.
```

#### S5 · Sonnet: precios en moneda local con Reflector
```
/goal En la rama feat/reflector-pricing: investiga en la documentación oficial de Reflector (reflector.network) el contrato oracle de Testnet para precios fiat/cripto y cómo consultarlo con @stellar/stellar-sdk (Soroban RPC, simulateTransaction de lastprice). Implementa src/pricing.js que devuelva el precio XLM y USDC en USD (y BOB si existe, si no USD→BOB con constante documentada). En el formulario de solicitud permite ingresar el monto en moneda local y calcula el equivalente con 7 decimales, guardando el monto en el activo. Añade https://soroban-testnet.stellar.org al connect-src del CSP en vercel.json. Tests con RPC mockeado. Terminado cuando check/test/build pasen. Documenta en README la sección "Stellar tools used".
```

#### S6 · Sonnet: Stellar Wallets Kit
```
/goal En la rama feat/wallets-kit: sustituye la dependencia exclusiva de globalThis.freighterApi en src/wallet.js por Stellar Wallets Kit (@creit.tech/stellar-wallets-kit), fijando versión, soportando al menos Freighter, xBull, Albedo y LOBSTR/WalletConnect en Testnet. Mantén las mismas garantías: red Testnet obligatoria, dirección de la billetera = remitente, hash firmado = hash revisado. Actualiza CSP en vercel.json si hace falta. Tests con un adaptador mockeado. Terminado cuando check/test/build pasen.
```

#### O1 · Opus (o Sonnet + revisión Opus): prueba de propiedad de la billetera
```
/goal En la rama feat/wallet-ownership: al vincular una billetera, exige que el usuario firme un mensaje-desafío (signMessage de la billetera, formato SEP-53) emitido y verificado en el servidor (nueva Vercel Function api/verify-wallet.js o Edge Function) con nonce de un solo uso y expiración de 5 min. Crea una migración que añada ayn_wallets.verified_at, permita insertar solo con verified_at null y que solo el servidor (service_role) lo marque. /api/fund-testnet y la creación de solicitudes deben exigir billetera verificada. Limita a 3 billeteras por usuario. Tests del verificador de firma (stellar-sdk Keypair.verify). No apliques migraciones ni despliegues. Terminado cuando check/test/build pasen y el agente code-reviewer y security-reviewer no reporten CRITICAL/HIGH.
```

#### O2 · Opus: corregir `verify-payment` (precisión, auditoría, path payments)
```
/goal En la rama fix/verify-payment: en supabase/functions/verify-payment/index.ts (1) obtén amount como texto (select con amount::text o vista) para evitar notación científica y pérdida de precisión; (2) registra kind='verify_failed' en ayn_audit_events en cada rechazo; (3) acepta operaciones path_payment_strict_receive y create_account (para XLM) además de payment, comparando destino, activo recibido y monto recibido; (4) restringe CORS a https://aynqora.vercel.app y *.vercel.app del proyecto; (5) añade tests Deno en supabase/functions/verify-payment/ con fetch de Horizon mockeado. No despliegues. Terminado cuando los tests Deno y npm check/test/build pasen.
```

#### O3 · Opus: escrow con Trustless Work
```
/goal Primero investiga la documentación oficial de Trustless Work (docs.trustlesswork.com) y redacta en docs/TRUSTLESS_WORK_PLAN.md el diseño: qué endpoints/SDK, qué roles (pagador, comercio, árbitro=AYNQORA o el propio pagador), flujo de estados y qué firma cada parte con su billetera. Detente y pide aprobación al usuario antes de implementar. Tras aprobación, en la rama feat/escrow: opción "Cobro con garantía" al crear solicitud, financiación del escrow por el pagador, botón "Confirmar entrega" que libera fondos, y estados visibles. Nada de claves privadas en el servidor; cualquier API key de Trustless Work solo como variable de entorno de Vercel. Terminado cuando check/test/build pasen y exista una guía de prueba manual en docs/.
```

#### S7 · Sonnet: onboarding y modo POS (UX)
```
/goal En la rama feat/onboarding-pos: (1) asistente de 3 pasos tras el primer login (conectar billetera → activar/habilitar USDC → primer cobro), recordando el progreso; (2) vista "Cobrar" con teclado numérico grande, botón Generar QR a pantalla completa y confirmación animada al detectarse el pago (usa transform/opacity, respeta prefers-reduced-motion); (3) badge TESTNET visible permanente en el header; (4) el campo de pegar hash queda como opción secundaria. Todo texto vía locale.js en 4 idiomas. Tests de las vistas en tests/views.integration.test.js. Terminado cuando check/test/build pasen y se vea bien a 375px y 1440px.
```

#### S8 · Sonnet: pruebas E2E con Playwright (contra preview, no producción)
```
/goal En la rama test/e2e: añade Playwright como devDependency y tests/e2e/ con: landing carga; ruta privada redirige a login; modo explore crea solicitud y muestra QR SEP-7 válido; cambio de idioma traduce la UI; vista a 375px sin overflow horizontal. Script "test:e2e" en package.json (no lo añadas al buildCommand de Vercel). Terminado cuando npm run test:e2e pase localmente con npm run dev.
```

### 9.3 Después de cada tarea

1. Pide `revisa los cambios con el agente code-reviewer` (y `security-reviewer` si toca auth, dinero o base de datos).
2. Haz commit con formato convencional (`feat: …`, `fix: …`), push de la rama y PR.
3. Revisa la **preview de Vercel** del PR antes del merge. Nunca hagas merge sin ver la preview.
4. Las migraciones las aplica una sola persona con acceso a Supabase, en orden, y anota en `docs/HANDOFF_EQUIPO.md` cuáles están aplicadas.

---

## 10. Checklist final del día de entrega

- [ ] Todos los miembros tienen perfil en Stellar Passport con GitHub y el repo está vinculado
- [ ] README con: problema, solución, "Stellar tools used", cómo ejecutarlo, enlace en vivo, vídeo y hashes de prueba
- [ ] Vídeo de 2–3 min con un pago **real** en Testnet y el hash en stellar.expert
- [ ] Demo probada en móvil (Android y iOS) y en escritorio
- [ ] Cuentas Testnet de respaldo fondeadas y Supabase "despierto" (actividad reciente)
- [ ] Ninguna afirmación en README o pitch que no esté probada (Mainnet, banca, etc.)
- [ ] Documentación coherente (versión, estado de Google OAuth)
