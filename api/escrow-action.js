// POST /api/escrow-action  { escrowId, action, signer, reason?, evidence? }   (Bearer Supabase session)
// Builds an UNSIGNED Trustless Work transaction for one escrow action and stores a single-use, 10-minute intent.
// The TW payload is built from the database row and server configuration only: the client chooses the action,
// its own signer address and (for dispute/deliver) a bounded free-text reason/evidence. Never roles, amount,
// asset, receiver or contract id.
// Roles: deploy/fund/approve_release = payer (fund/release bound to the payer user + address fixed at deploy; the
// merchant may pin the payer address in the draft); deliver = merchant owner with its verified wallet;
// dispute = payer or merchant.
// Before calling TW: intent limits are counted in the DB and, for a linked escrow, the contract is re-read and
// re-validated (mismatch -> tampered, 409). The returned XDR is parsed and inspected in full (escrow-tx.js).
import { randomUUID } from 'node:crypto';
import { reply } from './_lib/server.js';
import { authorizeAction, buildActionPayload, parseActionBody, rowRoles, securityLog } from './_lib/escrow-rules.js';
import { inspectEscrowTransaction } from './_lib/escrow-tx.js';
import { revalidateLinked } from './_lib/escrow-sync-core.js';
import { TAMPERED_MESSAGE, defaultDeps, escrowPrelude, replyUpstreamError } from './_lib/escrow-http.js';

const MAX_BODY_BYTES = 4096;
export const INTENT_TTL_MS = 10 * 60 * 1000;
const DENIED_MESSAGES = {
  not_found: 'El cobro con garantia no existe.',
  merchant_unverified: 'La billetera del comercio no esta verificada.',
  invalid_state: 'Esta accion no esta disponible en el estado actual del cobro.',
  expired: 'Este cobro con garantia ha expirado.',
  merchant_cannot_pay: 'El comercio no puede pagar su propio cobro.',
  signer_not_allowed: 'Esta billetera no puede pagar este cobro.',
  not_expected_payer: 'Este cobro solo puede pagarlo la billetera indicada por el comercio.',
  not_payer: 'Solo el pagador de este cobro puede hacer esta accion.',
  not_merchant: 'Solo el comercio, con su billetera verificada, puede marcar la entrega.',
  not_party: 'Solo el pagador o el comercio pueden abrir una disputa.',
  config_drift: 'La configuracion del servicio de garantia cambio. Contacta con AYNQORA antes de continuar.',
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
      const needsVerifiedMerchant = action === 'deploy' || action === 'deliver';
      const merchantVerified = needsVerifiedMerchant ? await ctx.store.isMerchantWalletVerified(row) : true;
      const verdict = authorizeAction({
        action, userId: ctx.user.id, signer, row, config: ctx.config, now: ctx.now, merchantVerified,
      });
      if (!verdict.ok) return reply(res, verdict.status, { message: DENIED_MESSAGES[verdict.reason] || 'Accion no permitida.' });

      // M1: limits counted BEFORE spending Trustless Work quota (the DB trigger re-checks atomically on insert).
      if (!(await ctx.store.withinIntentLimits(ctx.user.id, row.id, ctx.now))) {
        return reply(res, 429, { message: 'Demasiados intentos. Espera unos minutos.' });
      }
      // H2: the linked contract must still match what was agreed before we prepare anything for signature.
      if (action !== 'deploy') {
        const check = await revalidateLinked({ row, config: ctx.config, tw: ctx.tw, store: ctx.store });
        if (!check.ok) return reply(res, 409, { message: TAMPERED_MESSAGE });
      }

      const payload = buildActionPayload(action, { row, config: ctx.config, signer, extra: { reason, evidence } });
      const built = await ctx.tw.buildAction(action, payload);
      // H1: never trust TW. Parse the XDR and check source, fee, timebounds, the single operation, the contract,
      // function and arguments against the DB, and the whole authorization tree.
      const inspected = inspectEscrowTransaction(built.unsignedXdr, {
        action, signer, row, config: ctx.config, roles: rowRoles(row, ctx.config), now: ctx.now,
        expected: { txHash: built.txHash, contractId: built.contractId, reason, evidence },
      });
      if (!inspected.ok) {
        securityLog('unexpected_xdr', { escrowId: row.id, action, reason: inspected.reason });
        return reply(res, 502, { message: 'El servicio de garantia devolvio una transaccion inesperada. No la firmes.' });
      }
      const intentId = randomUUID();
      const expiresAt = new Date(ctx.now + INTENT_TTL_MS).toISOString();
      const stored = await ctx.store.insertIntent({
        id: intentId, escrow_id: row.id, user_id: ctx.user.id, action, signer, tx_hash: inspected.hash,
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
