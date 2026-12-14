// Shared request prelude for /api/escrow-* (not a deployed function: files under api/_lib are skipped).
// Order: method/origin/size -> feature flag (503) -> Supabase server config (503) -> Bearer session (401).
import { reply, preflight, bearerFrom, serverConfig } from './server.js';
import { escrowConfig } from './escrow-rules.js';
import { createEscrowStore } from './escrow-store.js';
import { createTrustlessWorkClient } from './trustless-work.js';
import { readUsdcBalance } from './soroban-balance.js';

export const DISABLED_MESSAGE = 'El cobro con garantia (escrow) no esta disponible en este momento.';
export const TAMPERED_MESSAGE = 'El contrato de este cobro ya no coincide con lo acordado. Las operaciones quedan bloqueadas y AYNQORA lo revisara.';
export const UPSTREAM_MESSAGE ='No se pudo conectar con el servicio de cuentas. Intenta nuevamente.';

export function defaultDeps() {
  return { env: process.env, fetchImpl: (...args) => globalThis.fetch(...args), now: () => Date.now() };
}

/**
 * Returns { body, user, config, store, tw, now } or null after replying with the error.
 */
export async function escrowPrelude(req, res, deps, maxBytes) {
  const pre = preflight(req, maxBytes);
  if (pre.error) {
    if (pre.allow) res.setHeader('Allow', pre.allow);
    reply(res, pre.error[0], { message: pre.error[1] });
    return null;
  }
  const config = escrowConfig(deps.env);
  const supabase = serverConfig(deps.env);
  if (!config.enabled || !supabase) {
    reply(res, 503, { message: DISABLED_MESSAGE, code: 'escrow_disabled' });
    return null;
  }
  const authorization = bearerFrom(req);
  if (!authorization) {
    reply(res, 401, { message: 'Inicia sesion para continuar.' });
    return null;
  }
  const store = createEscrowStore(supabase, deps.fetchImpl);
  let user;
  try {
    user = await store.authenticate(authorization);
  } catch {
    reply(res, 502, { message: UPSTREAM_MESSAGE });
    return null;
  }
  if (!user) {
    reply(res, 401, { message: 'La sesion no es valida. Vuelve a iniciar sesion.' });
    return null;
  }
  const tw = createTrustlessWorkClient({ apiKey: config.apiKey, baseUrl: config.baseUrl, fetchImpl: deps.fetchImpl });
  const readBalance = escrowContract => readUsdcBalance({
    fetchImpl: deps.fetchImpl, usdcContract: config.usdcContract, escrowContract, source: config.platform,
  });
  return { body: pre.body, user, config, store, tw, readBalance, now: deps.now() };
}

/** Maps a thrown TwError/StoreError (or anything else) to a generic reply. Never leaks upstream details. */
export function replyUpstreamError(res, error) {
  if (error?.publicMessage) return reply(res, error.httpStatus, { message: error.publicMessage });
  return reply(res, 502, { message: UPSTREAM_MESSAGE });
}
