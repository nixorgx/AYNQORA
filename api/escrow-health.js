// GET /api/escrow-health
// Public, read-only status of the escrow configuration: do the configured Trustless Work factories still exist on
// Testnet and still run an allowed WASM? Returns only { ok, status, ...counts }; never addresses, hashes or keys.
// A scheduled GitHub workflow polls it and fails on status 'stale'. The RPC result is cached for HEALTH_CACHE_MS
// per instance so the endpoint cannot be used to hammer the Soroban RPC.
import { reply } from './_lib/server.js';
import { escrowConfig } from './_lib/escrow-rules.js';
import { checkEscrowHealth } from './_lib/escrow-health.js';
import { defaultDeps } from './_lib/escrow-http.js';

export const HEALTH_CACHE_MS = 60_000;

export function createEscrowHealthHandler(deps = defaultDeps()) {
  let cached = null;
  return async function handler(req, res) {
    if (req.method !== 'GET') {
      res.setHeader('Allow', 'GET');
      return reply(res, 405, { message: 'Metodo no permitido.' });
    }
    const config = escrowConfig(deps.env);
    if (!config.enabled) return reply(res, 200, { ok: false, status: 'disabled' });
    const now = deps.now();
    if (!cached || now - cached.at >= HEALTH_CACHE_MS) {
      cached = { at: now, value: await checkEscrowHealth({ config, fetchImpl: deps.fetchImpl }) };
    }
    return reply(res, 200, cached.value);
  };
}

export default createEscrowHealthHandler();
