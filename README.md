# AYNQORA v0.1

> Tus pagos, sin fronteras. Prototipo funcional de cobros y lectura de transacciones en **Stellar Testnet**.

![Marca original de AYNQORA](./assets/aynqora-original-mark.png)

## Que incluye

- Identidad clara con el **primer isotipo** de AYNQORA (cintas entrelazadas), Sora + Inter, turquesa/plata/dorado/marino.
- **Navegacion exclusivamente por menu hamburguesa** en escritorio y movil; sin barra lateral persistente.
- Landing especifica para el producto, panel financiero sin cifras inventadas, vistas de billetera, cobros, envio y movimientos.
- Consulta en vivo de **balances y pagos** de cuentas publicas en `https://horizon-testnet.stellar.org`.
- Solicitudes de cobro **SEP-7** con activos XLM o creditos emitidos visibles en la cuenta, memos unicos y opcion de copiar enlace/QR.
- Verificacion conservadora de cobros (destino, monto, activo, emisor, memo y transaccion exitosa).
- Preparacion de envio **SEP-7** para revisar en una billetera externa compatible: **no** firma ni ejecuta envios automaticamente.
- Consulta publica de Stellar Expert para operaciones confirmadas.
- No contiene llaves secretas, cuentas de demostracion ficticias ni cifras falsas en el panel.

## Ejecutar

Requiere Node.js 20 o posterior. El MVP no requiere `npm install`.

```bash
npm run dev
```

Abrir `http://127.0.0.1:5173`.

```bash
npm run check
npm test
npm run build
```

`dist/` es una aplicacion estatica preparada para Vercel, Netlify, GitHub Pages o cualquier hosting de archivos estaticos. En Vercel, el build command es `npm run build` y el output directory es `dist`.

## Uso

1. En **Billetera**, pegar solo una direccion publica `G...` de Stellar Testnet. La app no requiere claves privadas ni frases semilla.
2. La app consulta Horizon y muestra balances y operaciones reales; si la cuenta no existe, informa el error.
3. En **Solicitudes de cobro**, seleccionar monto y activo, crear solicitud y copiar el SEP-7 o escanear QR.
4. Usar **Verificar** para encontrar un pago real con los parametros exactos; generar un enlace no marca un cobro como pagado.
5. En **Enviar pago**, preparar el SEP-7 y abrirlo con una billetera compatible; la confirmacion ocurre fuera de AYNQORA.

### Limitaciones v0.1

- **Solo Testnet**. No admite fondos reales; no prometer servicios de fiat, tarjeta bancaria o pasarelas comerciales.
- Solicitudes y direccion de consulta se guardan en `localStorage` **del navegador actual**, sin sincronizacion ni inicio de sesion.
- El QR usa `qrcodejs@1.0.0` desde jsDelivr. Si el CDN no responde, el enlace SEP-7 sigue disponible.
- La conexion opcional con extensiones compatibles con `freighterApi` solo funciona cuando la pagina tiene disponible la API inyectada por la extension. Como alternativa siempre puedes pegar una clave publica.
- Para verificacion de pagos solo consulta los 50 mas recientes y maximo 10 coincidencias; las solicitudes antiguas o los pagos de tipos distintos pueden requerir inspeccion manual.
- No se realizan transferencias directamente dentro de la web y no se proporcionan servicios financieros regulados. Para una version comercial hacen falta autenticacion, seguridad de backend, pruebas E2E y revisiones regulatorias.

## Seguridad

- La aplicacion no solicita secretos, semillas ni contrasenas de billetera.
- Los enlaces de pago utilizan el esquema publico SEP-0007, fijado a la passphrase de **Testnet**.
- La lectura de cuentas publicas se realiza directamente en Horizon; el navegador consulta servicios externos.
- Un enlace o QR no verifica el pago. El estado solo cambia tras comprobar transaccion exitosa con memo, cantidad, activo y destinatario.
- Antes de aceptar pagos reales en el futuro, se debera revisar la gestion de firmas, verificacion de activos, proteccion contra repeticion, regulacion y control de errores.

## Estructura

```text
assets/             Logotipo inicial y lamina de origen
src/app.js          Vistas, navegacion, formularios, interacciones
src/stellar.js      Consultas y verificacion Horizon
src/utils.js        Validaciones y URI SEP-7
src/icons.js        Iconografia SVG original del MVP
src/styles.css      Sistema visual responsive
scripts/            Servidor local y build estatico
 tests/              Pruebas unitarias
```

## Referencias tecnicas

- Stellar SDK: https://stellar.github.io/js-stellar-sdk/
- Horizon Testnet: https://horizon-testnet.stellar.org/
- SEP-7: https://github.com/stellar/stellar-protocol/blob/master/ecosystem/sep-0007.md
- Extension: https://github.com/stellar/freighter-developer-docs

**Nota**: esta es una primera version de hackaton, no una aplicacion financiera lista para produccion.
