# Revisión como jurado de Trustless Work (14 dic 2026)

Tres revisiones independientes (integración Trustless Work, seguridad, recorrido de usuario). Solo lectura sobre `main` (`a39b4ae`). **Nada se probó con billeteras reales, con la API real de Trustless Work ni con login real.** Nota estimada como jurado: ~6,5/10 (seguridad 9, calidad 8, caso de uso 7, UX 7, uso de TW 6, documentación 5, demo 4).

## Corregido en este PR
README con "cómo probarlo en 2 minutos" y sección de Trustless Work con estado honesto; fila de Trustless Work en `docs/HACKATHON.md`; contradicción del kit multi-billetera en el README; contraste del botón primario y del foco; skip-link y `id` en `<main>`; tildes y una traducción faltante; `.claude/` y `supabase/.temp/` en `.gitignore`; `escrow-action` a 60 s en Vercel.

## Pendiente, por prioridad
1. **Ciclo real contra la API de Trustless Work** (key + dirección del contrato fábrica): deploy, fund, deliver, release; guardar las respuestas reales como fixtures. El inspector de XDR falla cerrado si el formato real difiere (nombre de función, argumentos, árbol de autorización).
2. Aceptar `contractId` nulo en el deploy (la documentación lo declara nullable): calcularlo con `predictContractId` en lugar de rechazar (`api/_lib/trustless-work.js`).
3. Confirmar que `approve_release` se permite desde `funded` sin marcar entrega; si no, exigir `delivered`.
4. Resolución de disputas en la app (`resolve-dispute`), varios hitos, vencimiento con devolución. Hoy el árbitro es manual y no verificado.
5. Cuenta de demo con billetera verificada y un escrow ya fondeado (en modo explorar el escrow está bloqueado por diseño). Plan B: vídeo del ciclo completo.
6. Seguridad media: hacer obligatoria `AYNQORA_ESCROW_WASM_HASHES` (hoy opcional); evitar el secuestro de un cobro en `draft` por un usuario ajeno (hacer obligatorio `expected_payer_address` o limitar la autorización); autoalojar scripts/SDK y cerrar `script-src`/`connect-src` en `vercel.json`.
7. Seguridad baja: `maxTime` de la transacción ≤ caducidad del intent; `from != wallet_address` en `verify-payment`; allowlist exacta de CORS en Edge Functions; aviso de que el nombre de negocio no está verificado.
8. Unificar estados y textos de los tres caminos de cobro (Cobrar, Recibir QR, Business); reescribir el hero de la landing.
9. Probar con una cuenta real que un cobro del espacio Business puede insertarse (políticas RLS revisadas en producción: exigen billetera de negocio verificada y registrada).
10. Rendimiento: cargar solo el idioma activo (locale ~257 KB sin comprimir) y optimizar el logo PNG (152 KB).

## Guion de demo de 3 minutos
Problema (0:00) → Cobrar con QR a pantalla completa y detección automática (0:20) → Recibir QR (0:50) → Cobro con garantía con cuenta de demo: fondear, entregar, liberar, enlaces a Stellar Expert (1:15) → seguridad: no custodio, XDR inspeccionado, estado on-chain (2:10) → idiomas y roadmap (2:35). Evitar en vivo: Smart QR (tasa ficticia), Business (segunda billetera), cámara.
