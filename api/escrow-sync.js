// POST /api/escrow-sync  { escrowId }   (Bearer Supabase session)
// Re-reads the escrow from the chain (TW on-chain read + balances, Horizon for funding) and applies the
// transition atomically. Idempotent, decided only by the server, throttled per escrow (one upstream read every
// SYNC_WINDOW_MS; other calls get the stored state). Returns only public fields (same as ayn_public_escrow).
import { reply } from './_lib/server.js';
import { isUuid } from './_lib/wallet-ownership.js';
import { TERMINAL_STATUSES, publicView } from './_lib/escrow-rules.js';
import { syncEscrow } from './_lib/escrow-sync-core.js';
import { defaultDeps, escrowPrelude, replyUpstreamError } from './_lib/escrow-http.js';

const MAX_BODY_BYTES = 1024;
export const SYNC_WINDOW_MS = 5000;

export function createEscrowSyncHandler(deps = defaultDeps()) {
  return async function handler(req, res) {
    const ctx = await escrowPrelude(req, res, deps, MAX_BODY_BYTES);
    if (!ctx) return;
    const escrowId = String(ctx.body.escrowId || '').toLowerCase();
    if (!isUuid(escrowId)) return reply(res, 400, { message: 'Identificador no valido.' });
    try {
      const row = await ctx.store.getEscrow(escrowId);
      if (!row) return reply(res, 404, { message: 'El cobro con garantia no existe.' });
      if (TERMINAL_STATUSES.includes(row.status)) return reply(res, 200, { ...publicView(row), changed: false });
      if (!(await ctx.store.claimSync(row.id, ctx.now, SYNC_WINDOW_MS))) {
        return reply(res, 200, { ...publicView(row), changed: false, throttled: true });
      }
      const result = await syncEscrow({ row, config: ctx.config, tw: ctx.tw, store: ctx.store });
      const fresh = result.changed ? (await ctx.store.getEscrow(escrowId)) || row : row;
      return reply(res, 200, { ...publicView({ ...fresh, status: result.status }), changed: result.changed });
    } catch (error) {
      return replyUpstreamError(res, error);
    }
  };
}

export default createEscrowSyncHandler();
