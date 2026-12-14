// POST /api/escrow-submit  { intentId, signedXdr }   (Bearer Supabase session; same user that created the intent)
// 1. The intent exists, belongs to the caller, is unused and unexpired.
// 2. The signed XDR carries byte-for-byte the transaction body of the intent (same hash) and a valid ed25519
//    signature from the intent signer (checked locally with node:crypto, before anything is sent).
// 3. The intent is consumed atomically (submitted_at is.null) and the XDR is sent via TW /stellar/send-transaction.
// 4. TW's txHash must equal the intent hash; the event is recorded and the escrow is re-synced from the chain.
import { reply } from './_lib/server.js';
import { isUuid } from './_lib/wallet-ownership.js';
import { TERMINAL_STATUSES, securityLog } from './_lib/escrow-rules.js';
import { MAX_XDR_BASE64_LENGTH, verifySignedXdr } from './_lib/stellar-xdr.js';
import { revalidateLinked, syncEscrow } from './_lib/escrow-sync-core.js';
import { TAMPERED_MESSAGE, defaultDeps, escrowPrelude, replyUpstreamError } from './_lib/escrow-http.js';

const MAX_BODY_BYTES = MAX_XDR_BASE64_LENGTH + 1024;
export const BURNED_SUFFIX = 'La operacion preparada ya no se puede reutilizar: vuelve a empezar y revisa antes el estado del cobro.';
const XDR_MESSAGES = {
  malformed_xdr: 'La transaccion firmada no es valida.',
  hash_mismatch: 'La transaccion firmada no coincide con la revisada. No se envio.',
  bad_signature_block: 'La transaccion firmada no es valida.',
  missing_signer_signature: 'La transaccion no esta firmada por la billetera esperada.',
};

/** Pure check of a stored intent. Returns { ok } or { ok: false, status, message }. */
export function evaluateIntent(intent, now) {
  if (!intent) return { ok: false, status: 404, message: 'La operacion no existe. Vuelve a empezar.' };
  if (intent.submitted_at) return { ok: false, status: 409, message: 'Esta operacion ya fue enviada.' };
  const expiry = Date.parse(intent.expires_at);
  if (!Number.isFinite(expiry) || expiry <= now) return { ok: false, status: 410, message: 'La operacion expiro. Vuelve a empezar.' };
  return { ok: true };
}

export function createEscrowSubmitHandler(deps = defaultDeps()) {
  return async function handler(req, res) {
    const ctx = await escrowPrelude(req, res, deps, MAX_BODY_BYTES);
    if (!ctx) return;
    const intentId = String(ctx.body.intentId || '').toLowerCase();
    const signedXdr = typeof ctx.body.signedXdr === 'string' ? ctx.body.signedXdr : '';
    if (!isUuid(intentId) || !signedXdr || signedXdr.length > MAX_XDR_BASE64_LENGTH) {
      return reply(res, 400, { message: 'Datos de envio no validos.' });
    }
    try {
      const intent = await ctx.store.getIntent(intentId, ctx.user.id);
      const verdict = evaluateIntent(intent, ctx.now);
      if (!verdict.ok) return reply(res, verdict.status, { message: verdict.message });
      const xdr = verifySignedXdr(signedXdr, intent);
      if (!xdr.ok) {
        if (xdr.reason === 'hash_mismatch' || xdr.reason === 'missing_signer_signature') {
          securityLog(xdr.reason, { intentId, escrowId: intent.escrow_id, action: intent.action });
        }
        return reply(res, 400, { message: XDR_MESSAGES[xdr.reason] });
      }

      const row = await ctx.store.getEscrow(intent.escrow_id);
      if (!row || TERMINAL_STATUSES.includes(row.status)) {
        return reply(res, 409, { message: 'Este cobro con garantia ya no admite operaciones.' });
      }
      // H2: re-validate the linked contract once more right before anything is sent.
      if (intent.action !== 'deploy') {
        const check = await revalidateLinked({ row, config: ctx.config, tw: ctx.tw, store: ctx.store });
        if (!check.ok) return reply(res, 409, { message: TAMPERED_MESSAGE });
      }
      if (!(await ctx.store.consumeIntent(intentId, ctx.user.id, new Date(ctx.now).toISOString()))) {
        return reply(res, 409, { message: 'Esta operacion ya fue enviada.' });
      }

      let sent;
      try {
        sent = await ctx.tw.sendTransaction(signedXdr);
      } catch (error) {
        // The intent is already consumed: tell the user to start again (sync will pick up the tx if it landed).
        if (error?.publicMessage) {
          return reply(res, error.httpStatus, { message: `${error.publicMessage} ${BURNED_SUFFIX}` });
        }
        throw error;
      }
      if (sent.txHash !== intent.tx_hash) {
        // Should be impossible after verifySignedXdr; refuse to record anything and let sync read the chain.
        securityLog('tw_hash_mismatch', { intentId, escrowId: row.id, action: intent.action });
        return reply(res, 502, { message: 'El servicio de garantia reporto otra transaccion. Revisa el estado del cobro.' });
      }
      await ctx.store.recordEvent({
        escrow_id: row.id, action: intent.action, actor_address: intent.signer, tx_hash: sent.txHash,
        ledger: sent.ledger, confirmed: false,
      });
      let escrowStatus = row.status;
      try {
        escrowStatus = (await syncEscrow({
          row, config: ctx.config, tw: ctx.tw, store: ctx.store, readBalance: ctx.readBalance,
        })).status;
      } catch {
        // The transaction is already on the network; the client polls /api/escrow-sync.
      }
      const lagging = sent.code === 'STELLAR_TX_SUBMITTED_INDEXER_LAGGING';
      return reply(res, lagging ? 202 : 200, {
        status: lagging ? 'pending' : 'submitted', txHash: sent.txHash, ledger: sent.ledger, escrowStatus,
      });
    } catch (error) {
      return replyUpstreamError(res, error);
    }
  };
}

export default createEscrowSubmitHandler();
