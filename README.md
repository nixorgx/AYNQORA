# AYNQORA 0.2 · Dos experiencias, una plataforma

**AYNQORA — Tus pagos, sin fronteras.** MVP informativo y de pagos sobre **Stellar Testnet**, con landing pública y un espacio personal que requiere una sesión de autenticación válida.

![Isotipo original de AYNQORA](./assets/aynqora-original-mark.png)

## Las dos vistas

**Pública** — `#/`: landing explicativa con propuesta de valor, funcionalidades, proceso de uso y acceso a crear cuenta o iniciar sesión. Se puede explorar sin usuario.

**Privada** — `#/app/overview` y subpáginas: sesión validada con Supabase Auth antes de renderizar. Al iniciar sesión se habilitan las cinco secciones: Resumen, Solicitudes de cobro, Enviar pago, Movimientos y Billetera. El menú lateral permanente **no existe**; toda la navegación se abre desde el botón hamburguesa.

También existen `#/login`, `#/register`, `#/forgot` y `#/reset`. El panel **no se desbloquea simulando un inicio de sesión**: utiliza el SDK oficial de Supabase y comprueba el usuario en el servidor con `auth.getUser()`.

## Ejecutar localmente

Requiere Node.js 20.12+ (se recomienda 22+). No requiere instalar paquetes npm: el SDK de autenticación y el QR cargan de CDNs durante la navegación.

```bash
cp .env.example .env.local
# Completar solo SUPABASE_URL y SUPABASE_PUBLISHABLE_KEY de un proyecto AYNQORA
npm run dev
```

Abrir `http://127.0.0.1:5173`. Se puede visitar la landing **sin** configurar autenticación; los formularios aparecerán deshabilitados de manera informativa hasta conectar Supabase.

```bash
npm run check
npm test
npm run build
```

Para Vercel: Build Command `npm run build`, Output Directory `dist`, y variables de entorno **SUPABASE_URL** + **SUPABASE_PUBLISHABLE_KEY**. El script `build` genera `dist/config.js` a partir de estas dos variables públicas. **Nunca** publiques `service_role`, `sb_secret_...`, contraseña de base de datos ni claves de billetera.

## Configurar autenticación real

1. Crear un **proyecto Supabase dedicado a AYNQORA**. No utilizar el proyecto de otra empresa o producto. Crear el proyecto en la organización y plan deseados.
2. En Supabase Dashboard > Authentication > Providers, habilitar Email / Password y mantener confirmación por correo para nuevos registros.
3. En Authentication > URL Configuration, fijar **Site URL** al dominio de AYNQORA y configurar **Redirect URLs** para la URL publicada (y `http://127.0.0.1:5173/**` para pruebas locales). Esto habilita confirmación de correo y recuperación de contraseña.
4. En Connect / API Keys, copiar solo el **Project URL** y la **publishable key** al archivo `.env.local` o a las variables públicas de la plataforma.
5. Reiniciar `npm run dev` o desplegar nuevamente para regenerar `config.js`.
6. Crear una cuenta, confirmar el email, iniciar sesión, abrir el panel y comprobar que `Cerrar sesión` vuelve a restringir todas las rutas `#/app/*`.

> **Estado actual:** no se ha provisionado un proyecto Supabase específico para AYNQORA ni configurado sus variables en Vercel. Por lo tanto, la interfaz y la lógica de autenticación están implementadas, pero **el inicio de sesión real permanece pendiente de configuración e integración E2E**. No se reutiliza la base de datos de Nova Bella.

## Funciones tras iniciar sesión

- Resumen financiero sin cifras falsas: balances y pagos reales de una dirección pública de **Stellar Testnet**.
- Billetera: guardar una dirección pública `G...`, consultar activos y abrir el explorador. Nunca se solicita la clave privada.
- Solicitudes de cobro: enlaces y QR **SEP-7**, activos de prueba, memo, estado y verificación estricta del pago contra datos reales de red.
- Enviar: preparar una solicitud SEP-7 para que una billetera compatible la revise y autorice. No mueve fondos por sí sola.
- Movimientos: historial de pagos confirmados desde Horizon Testnet.

### Datos guardados

La dirección pública y el historial de **solicitudes creadas en esta app** se guardan por ID de usuario en el `localStorage` del navegador. Es un almacenamiento **local, no privado frente a otros usuarios del mismo dispositivo y no sincronizado**. No se guarda en Supabase; este MVP no debe utilizarse para información financiera sensible. Para datos privados multiusuario será necesario incorporar un backend con RLS, y validar cada acción sensible en el servidor.

## Consideraciones y límites

- La autenticación controla el acceso **al panel en la UI**; como toda SPA estática, no oculta el código fuente ni convierte datos públicos de Stellar en datos secretos. Un backend con autorización es necesario para recursos privados.
- No procesa dinero real, fiat, tarjetas, depósitos ni retiros. No promete disponibilidad comercial.
- No existe generación de claves, firma de transacciones ni custodia de fondos en AYNQORA.
- La extensión Freighter es opcional; se puede consultar una cuenta pública sin ella.
- Los CDNs requieren conectividad. En caso de que el SDK Supabase no cargue, el inicio de sesión permanece deshabilitado; no se simula una sesión.
- No se han probado aún los flujos reales de registro/inicio/cierre de sesión con un Supabase exclusivo (faltan las credenciales públicas y el proyecto).

## Estructura

```text
index.html                 HTML público y scripts de CDN
src/app.js                 Landing, sesión, rutas, formularios y panel
src/auth.js                Adaptador oficial Supabase Auth (browser)
src/routes.js              Resolución de rutas y guard de autenticación
src/stellar.js             Consultas de red y verificación
src/utils.js               Validaciones y enlaces SEP-7
src/styles.css             Sistema visual claro responsive, Sora + Inter
assets/aynqora-original-mark.png  Isotipo original
scripts/public-config.mjs  Validación y emisión de configuración pública
scripts/dev-server.mjs     Servidor local
scripts/build.mjs          Build estático para Vercel
tests/                     Pruebas unitarias
```

**AYNQORA v0.2 sigue siendo un MVP de hackatón, no un servicio financiero listo para producción.**
