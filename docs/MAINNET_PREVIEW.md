# AYNQORA | Mainnet noncustodial preview

## Alcance implementado

Este módulo es una integración **independiente**, accesible en la ruta de exploración `#/explore/mainnet` y, para usuarios autenticados, `#/app/mainnet`. En esta versión preliminar:

- Conecta billeteras Stellar externas mediante el selector de Stellar Wallets Kit; exige la red **Public Global Stellar Network ; September 2015** antes de preparar una transacción. El usuario conserva sus claves privadas.
- Consulta una cuenta real mediante `https://horizon.stellar.org`, mostrando XLM, USDC del emisor oficial de Circle y pagos recientes.
- Permite compartir la dirección pública y obtener un QR de recepción.
- Prepara pagos XLM y USDC con destino activo, validación del memo, límite decimal, verificación de trustline USDC y saldos/reservas XLM.
- Antes de solicitar la firma, muestra monto, activo, destino, memo, comisión estimada y red. Requiere confirmación expresa del usuario.
- La billetera firma externamente; se verifica que la transacción firmada coincida con el hash revisado y que haya una firma correspondiente al remitente. Se envía a Horizon Public y, ante respuestas inciertas, se muestra un hash que el usuario debe verificar **sin reenvío automático**.

## Límites de red

**Los servicios antiguos siguen en Testnet**: Cobrar, Solicitudes, Business, Smart QR, AYNQORA Card, cobro con garantía/escrow, confirmaciones en Supabase, pagos con fiat y otros enlaces existentes. La nueva pantalla **no** convierte dichos servicios a Mainnet y no genera saldo fiat real ni compraventa de moneda. Los activos Mainnet y Testnet se mantienen separados en UI, firma y APIs. No hay custodias ni claves privadas gestionadas por AYNQORA.

## Bloqueantes antes de un lanzamiento público con fondos reales

1. Auditoría independiente de seguridad del ciclo completo de firma, compatibilidad de WalletConnect/Varial/LOBSTR/xBull y resistencia a XSS/supply-chain (módulos dinámicos de terceros).
2. Pruebas reales en Mainnet entre dos billeteras propias con montos mínimos, tras consentimiento de sus titulares; verificar en Stellar Expert hashes, efectos, memo y recuperaciones ante latencia/errores.
3. Confirmar la política de cuentas multisig, transacciones patrocinadas, reservas, memo obligatorio y comisiones dinámicas, así como las trustlines autorizadas de USDC.
4. Separación de sesiones y billeteras al cambiar de red, con bloqueo de firmas si la red declarada o verificada no coincide.
5. Revisar política de privacidad, términos, soporte, límites, prevención de fraude y obligaciones legales/regulatorias del país o países donde se vaya a ofrecer.
6. Agregar pruebas de pagos Mainnet de extremo a extremo y revisión de seguridad de los componentes que se despliegan públicamente.

## Pruebas ya realizadas

- 502 pruebas unitarias de JavaScript (incluidos ocho casos de Mainnet simulados).
- 49 pruebas de navegador sobre UI, rutas y Testnet anterior.
- Comprobación de disponibilidad de Horizon Mainnet.
- **Ninguna operación con fondos reales ha sido firmada o transmitida durante estas pruebas**.

La rama de funcionalidad se presenta para revisión. No debe tratarse como un procesador de pagos real auditado o listo para producción hasta superar las pruebas y auditoría descritas.
