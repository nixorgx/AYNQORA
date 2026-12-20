# Transferencias en Mainnet · pendiente de aprobación

La conexión de lectura, el historial y el QR se revisan por separado en [PR #8](https://github.com/nixorgx/AYNQORA/pull/8). Esta rama conserva los casos de transferencia de la [implementación original](https://github.com/nixorgx/AYNQORA/tree/e259c80ddb733e5380d5868d0c7b95214a1bfe0f) en un banco de pruebas aislado. Se conservan los archivos de producción de main. El historial original permanece en Git.

Ejecutar `node --test tests/mainnet-transfers-offline.test.js` tras `npm ci`. El SDK firma XDR de ejemplo con claves efímeras de prueba. Ninguna transacción se transmite. No hay cliente Horizon de escritura ni control de activación en el navegador.

La prueba cubre importes, reservas simuladas, comisiones, destinatarios, emisor y líneas de confianza, memo, cuenta y red, cambios del cuerpo firmado y resultado incierto. No acredita compatibilidad de extensiones ni recepción de fondos reales.

Antes de habilitar transferencias se requiere reserva dinámica, verificación de umbrales y emisor, conciliación persistente de intentos y confirmación explícita del titular. Exigir una nueva revisión del código de producción y aprobación de Nicolás. Nunca activar el envío mediante una variable pública. Mantener los contratos de garantía en Testnet.
