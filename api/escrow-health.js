// GET /api/escrow-health
// Public, read-only configuration check. Only a fixed reason code may leave the server when disabled.
// A scheduled GitHub workflow polls it and fails on status 'stale'. The RPC result is cached for HEALTH_CACHE_MS
// per instance so the endpoint cannot be used to hammer the Soroban RPC.
import { expectedDomain, reply, serverConfig } from './_lib/server.js';
import { escrowConfig } from './_lib/escrow-rules.js';
import { checkEscrowHealth } from './_lib/escrow-health.js';
import { defaultDeps } from './_lib/escrow-http.js';

export const HEALTH_CACHE_MS = 60_000;

// Never forward unexpected validator output, upstream messages or environment values.
const PUBLIC_REASONS = new Set([
  'invalid_api_key', 'invalid_api_url', 'invalid_role_address', 'overlapping_roles',
  'invalid_usdc_issuer', 'invalid_factory_allowlist', 'invalid_wasm_allowlist',
]);

function disabledReason(config, env, req) {
  if (!config.enabled) {
    if (config.reason === 'disabled') return 'missing_api_key';
    return PUBLIC_REASONS.has(config.reason) ? config.reason : 'invalid_config';
  }
  // Match the Supabase check in escrowPrelude and the production wallet verification prerequisite.
  if (!serverConfig(env)) return 'invalid_supabase_config';
  if (env.VERCEL_ENV === 'production' && !expectedDomain(req, env)) return 'invalid_app_domain';
  return null;
}

export function createEscrowHealthHandler(deps = defaultDeps()) {
  let cached = null;
  return async function handler(req, res) {
    if (req.method !== 'GET') {
      res.setHeader('Allow', 'GET');
      return reply(res, 405, { message: 'Metodo no permitido.' });
    }
    const config = escrowConfig(deps.env);
    const reason = disabledReason(config, deps.env, req);
    if (reason) return reply(res, 200, { ok: false, status: 'disabled', reason });
    const now = deps.now();
    if (!cached || now - cached.at >= HEALTH_CACHE_MS) {
      cached = { at: now, value: await checkEscrowHealth({ config, fetchImpl: deps.fetchImpl }) };
    }
    return reply(res, 200, cached.value);
  };
}

export default createEscrowHealthHandler();
