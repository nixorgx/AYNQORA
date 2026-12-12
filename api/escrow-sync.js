// POST /api/escrow-sync  { escrowId }   (Bearer Supabase session)
// Re-reads the escrow from the chain (TW on-chain read, Soroban RPC balance, Horizon for funding) and applies the
// transition atomically. Idempotent and decided only by the server.
// Access: the merchant owner and the bound payer; while the escrow is draft/awaiting_funding, also a user who has
// requested a deploy for it (the would-be payer polling after signing). Others get 403.
// Limits: one upstream read per escrow every SYNC_WINDOW_MS (others get the stored state) and SYNC_USER_LIMIT
// calls per user per minute (429). Returns only public fields (same as ayn_public_escrow).
import { reply } from './_lib/server.js';
import { isUuid } from './_lib/wallet-ownership.js';
import { TERMINAL_STATUSES, publicView } from './_lib/escrow-rules.js';
import { syncEscrow } from './_lib/escrow-sync-core.js';
import { defaultDeps, escrowPrelude, replyUpstreamError } from './_lib/escrow-http.js';

const MAX_BODY_BYTES = 1024;
export const SYNC_WINDOW_MS = 5000;
export const SYNC_USER_LIMIT = 30;
const SYNC_USER_WINDOW_SECONDS = 60;

async function isParty(row, userId, store) {
  if (userId === row.user_id || (row.payer_user_id && userId === row.payer_user_id)) return true;
  if (row.status !== 'draft' && row.status !== 'awaiting_funding') return false;
  return store.hasDeployIntent(row.id, userId);
}

export function createEscrowSyncHandler(deps = defaultDeps()) {
  return async function handler(req, res) {
    const ctx = await escrowPrelude(req, res, deps, MAX_BODY_BYTES);
    if (!ctx) return;
    const escrowId = String(ctx.body.escrowId || '').toLowerCase();
    if (!isUuid(escrowId)) return reply(res, 400, { message: 'Identificador no valido.' });
    try {
      if (!(await ctx.store.takeRateToken(ctx.user.id, 'sync', SYNC_USER_LIMIT, SYNC_USER_WINDOW_SECONDS))) {
        return reply(res, 429, { message: 'Demasiadas consultas. Espera un momento.' });
      }
      const row = await ctx.store.getEscrow(escrowId);
      if (!row) return reply(res, 404, { message: 'El cobro con garantia no existe.' });
      if (!(await isParty(row, ctx.user.id, ctx.store))) {
        return reply(res, 403, { message: 'Solo el comercio o el pagador de este cobro pueden consultarlo.' });
      }
      if (TERMINAL_STATUSES.includes(row.status)) return reply(res, 200, { ...publicView(row), changed: false });
      if (!(await ctx.store.claimSync(row.id, ctx.now, SYNC_WINDOW_MS))) {
        return reply(res, 200, { ...publicView(row), changed: false, throttled: true });
      }
      const result = await syncEscrow({ row, config: ctx.config, tw: ctx.tw, store: ctx.store, readBalance: ctx.readBalance });
      const fresh = result.changed ? (await ctx.store.getEscrow(escrowId)) || row : row;
      return reply(res, 200, { ...publicView({ ...fresh, status: result.status }), changed: result.changed });
    } catch (error) {
      return replyUpstreamError(res, error);
    }
  };
}

export default createEscrowSyncHandler();
