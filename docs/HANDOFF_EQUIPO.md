# AYNQORA — Traspaso para el equipo
**Estado a 9 de diciembre de 2026 · versión 0.6 · rama main**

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
- Siete tablas PostgreSQL con RLS, Edge Function `verify-payment` y RPC confirm-only con permisos de servicio.
- Activación inicial de cuentas nuevas Stellar Testnet mediante Friendbot, con servidor que comprueba sesión Supabase, dirección vinculada y estado previo en Horizon. El servicio no recarga cuentas activas.
- Inspección de cuentas Stellar **Mainnet solo lectura**. No se admiten pagos de valor real, banca/fiat ni custodia.

## Lo que el equipo debe cerrar antes de la demostración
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
La versión 0.5 es un MVP no custodial. **Testnet** no mueve dinero de valor real. No afirmar que hay pagos Mainnet o integración con bancos; solo hay consultas Mainnet de lectura. El código y las verificaciones aún no constituyen una auditoría financiera independiente.

Consultar además `README.md`, `docs/SECURITY.md`, `docs/GOOGLE_OAUTH.md` y `docs/HACKATHON.md`.
