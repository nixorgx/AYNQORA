# AYNQORA — Traspaso para el equipo
**Estado a 10 de diciembre de 2026 · versión 0.9 · rama main**

## Accesos y fuentes de verdad
- Repositorio: https://github.com/nixorgx/AYNQORA (rama principal: `main`).
- Sitio publicado: https://aynqora.vercel.app (despliegue automático desde GitHub).
- Supabase exclusivo de AYNQORA: proyecto `miekgftdsorknihtrnoa`, organización `CODEXA` (Free), distinto del proyecto Nova Bella.
- Google Cloud: proyecto `aynqora`; proveedor Google configurado en Supabase Auth.
- **No subir secretos al repositorio.** Google OAuth Client Secret y claves administrativas deben permanecer en sus paneles respectivos. No compartir contraseñas, semillas, claves privadas de Stellar ni claves `service_role`.

## Qué está implementado
- Landing pública y panel privado, Supabase Auth por email/contraseña y Google OAuth.
- El propietario **confirmó que el acceso con Google funciona** en el sitio publicado (9 dic. 2026). No es un resultado de E2E automatizado.
- Español, inglés, portugués y francés; menú hamburguesa y logotipo original.
- Billeteras de dirección pública/watch-only y conexión externa Varial; transferencias **Stellar Testnet** firmadas por el titular previstas en el frontend.
- Solicitudes de cobro en XLM y enlaces/QR SEP-7; lectura de cámara o imagen; historial de Horizon.
- Ocho tablas PostgreSQL con RLS, Edge Function `verify-payment` y RPC confirm-only con permisos de servicio.
- Activación inicial de cuentas nuevas Stellar Testnet mediante Friendbot, con servidor que comprueba sesión Supabase, dirección vinculada y estado previo en Horizon. El servicio no recarga cuentas activas.
- Nueva sección Tarjeta virtual: una única emisión por usuario verificada por clave primaria en Supabase; identificador AYNQORA aleatorio e inmutable, vinculado permanentemente a la dirección pública Testnet seleccionada.
- Personalización de tarjeta: diseño Original más cinco estilos (Océano, Perla, Aurora, Ónix, Esmeralda), todos construidos con CSS y el logo oficial, sin chip ni CVV. La preferencia `theme` se almacena en Supabase por usuario y puede modificarse sin emitir una nueva tarjeta ni alterar el QR.
- Cobro por tarjeta: número público y QR conducen a `#/pay/AYN-...`; un RPC limitado resuelve la dirección y permite preparar la transferencia firmada por Varial. También se admite introducir el ID en Enviar pago.
- QR sin fricción: la nueva vista `#/app/receive` genera automáticamente un QR permanente a partir de la tarjeta existente o del monedero público y permite descargar PNG, copiar y compartir enlace. `#/app/scan` acepta cámara, imagen con lectura automática y código pegado. El flujo de cobro con monto crea la solicitud SEP-7 y su memo desde el mismo formulario.
- Inspección de cuentas Stellar **Mainnet solo lectura**. No se admiten pagos de valor real, banca/fiat ni custodia.

## Lo que el equipo debe cerrar antes de la demostración
- [ ] **Diseños de tarjeta:** comprobar los seis estilos y el logo oficial, lectura del ID en móvil, selección antes de emitir y cambio tras emitir. Cerrar e iniciar sesión desde otro dispositivo y verificar persistencia; confirmar que cambiar `theme` no afecta ID, red, dirección, QR o emisión única.
- [ ] **Permisos de tarjeta:** probar que un usuario solo pueda cambiar su `theme`, no `user_id`, `public_id` o `wallet_address`, y que no pueda modificar la tarjeta de otra cuenta.
- [ ] **QA QR real en móvil:** verificar generación al abrir Recibir, descarga PNG, compartir por Android/iOS, impresión y lectura de QR con y sin tarjeta. Usar cámara e importar imagen, validar ambos caminos y permisos.
- [ ] **Cobro en un paso:** introducir monto y concepto en Recibir, generar solicitud SEP-7, comprobar memo exclusivo y luego estado pendiente hasta verificación real de Testnet.
- [ ] **Identidad visual:** comprobar logo original dentro de la tarjeta, numeraciones decorativas eliminadas y responsive en 320–1024 px en navegadores reales.
- [ ] **Tarjeta de un solo uso:** crear una con usuario y billetera vinculada, volver a iniciar sesión y comprobar persistencia; en otra sesión del mismo usuario el botón no debe aparecer. Intentar solicitudes duplicadas en paralelo y confirmar que SQL solo permite una fila por `user_id`.
- [ ] **Pago por tarjeta:** escanear el QR en un móvil, comprobar destino, introducir XLM, conectar billetera del remitente y firmar en Varial; probar el identificador manualmente en Enviar pago.
- [ ] **Seguridad del identificador:** comprobar permisos de RLS, que la búsqueda pública no exponga emails ni user_id, entradas inválidas y tarjetas inexistentes; validar que la billetera del receptor realmente le pertenezca mediante firma antes de uso financiero real.
- [ ] **PIN adicional:** sigue pendiente. No permitir ni presentar movimientos autorizados solo mediante un código de tarjeta. Actualmente se requiere la firma de Varial.
- [ ] **Alta de billetera nueva:** verificar desde la web de producción con un usuario real, dirección pública de Varial sin activar, botón Solicitar XLM gratis, confirmación por Horizon y saldo actualizado. Comprobar rechazo sin sesión, otras direcciones, fallos Friendbot y cuenta ya activa.
- [ ] **Pago real end-to-end en Testnet:** dos usuarios con cuentas y billeteras financiadas; crear solicitud, escanear QR, firmar en Varial, enviar, esperar confirmación de red y mostrar hash en Stellar Explorer.
- [ ] **Cobro y conciliación:** probar que la factura queda `paid` solo si se valida su memo, cantidad, activo, dirección, hash y ventana temporal por `verify-payment`; probar hash inválido, duplicado, vencimiento y errores de Horizon.
- [ ] **Datos aislados:** dos cuentas Supabase distintas; comprobar que una no puede leer/modificar las billeteras, comercios y cobros privados de la otra. Cerrar sesión e iniciar de nuevo para comprobar persistencia.
- [ ] **Autenticación Google para público:** comprobar estado de publicación/audiencia en Google Auth Platform; una cuenta no incluida como tester debe poder acceder si el producto es público. Verificar callback, logout y recuperación email en navegador incógnito.
- [ ] **QA real en móvil y escritorio:** Firefox, Chromium y Safari; permiso de cámara, rechazo de permiso, carga de imagen, interfaz responsive, estados de carga y errores claros.
- [ ] **Idiomas:** comprobar todos los textos, mensajes de error, formatos y accesibilidad en es/en/pt/fr; completar las cadenas faltantes.
- [ ] **Seguridad:** revisión de QR/SEP-7 y límites de confianza; CSRF/OAuth callbacks, CSP, CDN/SRI, rate limiting, privacidad, no uso de secretos, pruebas de RLS, monitorización de errores.
- [ ] **Documentar las pruebas:** capturas o video de cobro verdadero en Testnet con hash verificable; no mostrar una factura local como pagada si no lo está en la red.
- [ ] **Entrega del hackatón:** revisar instrucciones y fecha oficial de Build Your Bridge, perfiles de equipo y enlaces en Stellar Passport, README y video de demostración.

## Cómo ejecutar localmente
Requiere Node.js 22.x y conexión a Internet para librerías CDN.

```bash
npm run dev
npm run check
npm test
npm run build
```

Crea `.env.local` desde `.env.example` con solo `SUPABASE_URL` y `SUPABASE_PUBLISHABLE_KEY` públicos. **No subas `.env.local` ni secretos al control de versiones**. Para Vercel, los valores públicos ya están configurados como variables del proyecto, pero los compañeros necesitan permisos del proyecto para ver/cambiar ajustes.

## Permisos de colaboración
Invitar al equipo desde **GitHub → repositorio AYNQORA → Settings → Collaborators** con permisos de escritura según necesidad. El acceso a GitHub **no** otorga por sí solo acceso al panel de Supabase, Vercel o Google Cloud: conceder los permisos mínimos necesarios de forma independiente.

## Notas de alcance
La versión 0.9 es un MVP no custodial. **Testnet** no mueve dinero de valor real. No afirmar que hay pagos Mainnet o integración con bancos; solo hay consultas Mainnet de lectura. El código y las verificaciones aún no constituyen una auditoría financiera independiente.

Consultar además `README.md`, `docs/SECURITY.md`, `docs/GOOGLE_OAUTH.md` y `docs/HACKATHON.md`.
