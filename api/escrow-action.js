// POST /api/escrow-action  { escrowId, action, signer, reason?, evidence? }   (Bearer Supabase session)
// Builds an UNSIGNED Trustless Work transaction for one escrow action and stores a single-use, 10-minute intent.
// The TW payload is built from the database row and server configuration only: the client chooses the action,
// its own signer address and (for dispute/deliver) a bounded free-text reason/evidence. Never roles, amount,
// asset, receiver or contract id.
// Roles: deploy/fund/approve_release = payer (fund/release bound to the payer user + address fixed at deploy);
// deliver = merchant owner with its verified wallet; dispute = payer or merchant. The merchant wallet must be
// verified (ayn_wallets.verified_at). Intents are rate limited in the database (trigger ayn_escrow_intent_guard).
import { randomUUID } from 'node:crypto';
import { reply } from './_lib/server.js';
import { authorizeAction, buildActionPayload, parseActionBody } from './_lib/escrow-rules.js';
import { inspectUnsignedXdr } from './_lib/stellar-xdr.js';
import { defaultDeps, escrowPrelude, replyUpstreamError } from './_lib/escrow-http.js';

const MAX_BODY_BYTES = 4096;
export const INTENT_TTL_MS = 10 * 60 * 1000;
const DENIED_MESSAGES = {
  not_found: 'El cobro con garantia no existe.',
  merchant_unverified: 'La billetera del comercio no esta verificada.',
  invalid_state: 'Esta accion no esta disponible en el estado actual del cobro.',
  expired: 'Este cobro con garantia ha expirado.',
  merchant_cannot_pay: 'El comercio no puede pagar su propio cobro.',
  signer_not_allowed: 'Esta billetera no puede pagar este cobro.',
  not_payer: 'Solo el pagador de este cobro puede hacer esta accion.',
  not_merchant: 'Solo el comercio, con su billetera verificada, puede marcar la entrega.',
  not_party: 'Solo el pagador o el comercio pueden abrir una disputa.',
};

export function createEscrowActionHandler(deps = defaultDeps()) {
  return async function handler(req, res) {
    const ctx = await escrowPrelude(req, res, deps, MAX_BODY_BYTES);
    if (!ctx) return;
    const parsed = parseActionBody(ctx.body);
    if (!parsed.ok) return reply(res, 400, { message: 'Datos de la accion no validos.' });
    const { escrowId, action, signer, reason, evidence } = parsed.value;
    try {
      const row = await ctx.store.getEscrow(escrowId);
      if (!row) return reply(res, 404, { message: DENIED_MESSAGES.not_found });
      const merchantVerified = await ctx.store.isMerchantWalletVerified(row);
      const verdict = authorizeAction({
        action, userId: ctx.user.id, signer, row, config: ctx.config, now: ctx.now, merchantVerified,
      });
      if (!verdict.ok) return reply(res, verdict.status, { message: DENIED_MESSAGES[verdict.reason] || 'Accion no permitida.' });

      const payload = buildActionPayload(action, { row, config: ctx.config, signer, extra: { reason, evidence } });
      const built = await ctx.tw.buildAction(action, payload);
      // Never trust TW's shape: the XDR must be an unsigned Testnet v1 envelope from `signer` whose hash is txHash.
      const inspected = inspectUnsignedXdr(built.unsignedXdr);
      if (!inspected.ok || inspected.hash !== built.txHash || inspected.source !== signer) {
        return reply(res, 502, { message: 'El servicio de garantia devolvio una transaccion inesperada. No la firmes.' });
      }
      const intentId = randomUUID();
      const expiresAt = new Date(ctx.now + INTENT_TTL_MS).toISOString();
      const stored = await ctx.store.insertIntent({
        id: intentId, escrow_id: row.id, user_id: ctx.user.id, action, signer, tx_hash: built.txHash,
        tx_body_len: inspected.bodyLength, predicted_contract_id: built.contractId, expires_at: expiresAt,
      });
      if (!stored.ok) {
        if (stored.rateLimited) return reply(res, 429, { message: 'Demasiados intentos. Espera unos minutos.' });
        return reply(res, 409, { message: 'No se pudo preparar la transaccion para este cobro.' });
      }
      return reply(res, 201, {
        intentId, action, unsignedXdr: built.unsignedXdr, txHash: built.txHash, expiresAt,
        ...(built.contractId ? { contractId: built.contractId } : {}),
      });
    } catch (error) {
      return replyUpstreamError(res, error);
    }
  };
}

export default createEscrowActionHandler();
