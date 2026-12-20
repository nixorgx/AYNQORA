# Stellar Mainnet · revisión previa a la activación

La versión de consulta se basa en main ea3655b y adapta la PR #3 (e259c80). Conserva la ruta Billetera, la navegación, la sesión y el adaptador de firma de Testnet. No importa el módulo de envíos de la PR #3. El envío real requiere una revisión independiente y aprobación explícita del responsable.

## Prueba sin mover fondos

1. En Billetera selecciona Mainnet. Con Varial/Freighter en la red pública permite compartir la dirección. No se requiere firmar. Si la extensión informa otra red, vuelve a configurarla y conecta de nuevo.
2. Contrasta la dirección completa, los saldos XLM y USDC de Circle y las operaciones con Horizon público. Los saldos son totales, no una estimación del importe disponible. Se muestran pagos simples de esos activos entre los últimos 50 registros de payments. El explorador ofrece el historial ampliado.
3. Lee el QR con una segunda billetera sin confirmar envíos. Verifica destino y red pública. El QR es una instrucción de recepción SEP-7 sin importe, no prueba propiedad ni acredita un pago. No lo uses para destinatarios que necesiten memo. Para consulta manual de una dirección ajena no se ofrece QR.
4. Selecciona Testnet. Comprueba que el destino de cobro, las solicitudes, las tarjetas y la garantía originales siguen en Testnet. Las consultas públicas desaparecen al abandonar la vista. Desconectar en la aplicación elimina la vista local. Los permisos de la extensión se revocan en la propia billetera.

## Revisión de la propuesta de transferencias

- La PR #3 limita el envío a una operación, compara el hash firmado con el revisado, comprueba el firmante y usa vencimiento de 180 segundos. Valida fondos, pasivos, autorización y capacidad de la trustline. No habilitar esta ruta con un interruptor del navegador.
- La propuesta modifica la red de un kit compartido y permite adaptadores sin red verificable. La vista de consulta usa una conexión de consulta separada y exige la frase pública de red exacta. Para enviar, volver a leer cuenta y red antes de firmar y comprobarlas después de la firma. Exigir verificación de firma incluso si falla la carga del SDK. Limitar la primera versión a cuentas y umbrales compatibles.
- La reserva calculada en la propuesta usa una constante. Obtener reserva y comisiones de datos recientes de la red. Mostrar comisión máxima, saldo disponible, destinatario completo, memo y emisor. Confirmar el indicador SEP-29, cuentas de custodia, pasivos y autorizaciones de ambos extremos. Revalidar el XDR exacto con el SDK antes de enviar.
- Un ticker por sí solo no identifica USDC. Se filtra por tipo y emisor de Circle en saldo e historial. Excluir pagos fallidos o ajenos.
- La propuesta mantiene el hash pendiente en memoria. Antes de habilitar envíos, implementar recuperación tras recarga por red y cuenta, conciliación de secuencia y hash, y prevención de doble envío entre pestañas. Una respuesta incierta exige consulta previa. Nunca guardar semillas, claves privadas o XDR firmados en registros.
- Requerir pruebas con extensiones reales, rechazo, cambio de cuenta, caducidad, comisión excesiva, destinatario incorrecto, memo obligatorio, emisor falso y respuesta incierta. Mantener Trustless Work y cobros persistentes en Testnet. La aprobación del equipo para esta vista no autoriza transferencias.

## Reversión

Revertir únicamente la PR de lectura o restaurar el despliegue aprobado anterior tras comprobar su configuración. No restaurar credenciales comprometidas. No se necesitan migraciones.
