// POST /api/wallet-challenge  { address }
// Issues a single-use, 5-minute ownership challenge for a wallet the caller has linked.
// Only sha256(nonce) is stored (service_role only table ayn_wallet_challenges).
// The per-user rate limit is enforced atomically in the database (trigger ayn_challenge_rate_limit).
import { randomUUID } from 'node:crypto';
import {
  reply, checkedFetch, preflight, bearerFrom, serverConfig, serviceHeaders, userHeaders, authenticate, expectedDomain,
  DOMAIN_MISSING_MESSAGE,
} from './_lib/server.js';
import { createChallenge, isOwnershipKey, accountLabel } from './_lib/wallet-ownership.js';

const MAX_BODY_BYTES = 1024;
export const RATE_LIMIT_MARKER = 'ayn_challenge_rate_limited';

async function isRateLimitError(response) {
  try {
    const body = await response.json();
    return String(body?.message || '').includes(RATE_LIMIT_MARKER);
  } catch {
    return false;
  }
}

export default async function handler(req, res) {
  const pre = preflight(req, MAX_BODY_BYTES);
  if (pre.error) {
    if (pre.allow) res.setHeader('Allow', pre.allow);
    return reply(res, pre.error[0], { message: pre.error[1] });
  }
  const address = String(pre.body.address || '').trim();
  if (!isOwnershipKey(address)) return reply(res, 400, { message: 'Direccion Stellar no valida.' });

  const authorization = bearerFrom(req);
  if (!authorization) return reply(res, 401, { message: 'Inicia sesion para verificar tu billetera.' });

  const config = serverConfig();
  if (!config) return reply(res, 503, { message: 'La verificacion de billeteras no esta disponible.' });
  const domain = expectedDomain(req);
  if (!domain) return reply(res, 503, { message: DOMAIN_MISSING_MESSAGE });

  try {
    const user = await authenticate(config, authorization);
    if (!user) return reply(res, 401, { message: 'La sesion no es valida. Vuelve a iniciar sesion.' });

    // Ownership of the row is enforced by RLS with the caller's own JWT.
    const walletQuery = new URL(config.url + '/rest/v1/ayn_wallets');
    walletQuery.searchParams.set('select', 'id,verified_at');
    walletQuery.searchParams.set('user_id', 'eq.' + user.id);
    walletQuery.searchParams.set('public_key', 'eq.' + address);
    walletQuery.searchParams.set('network', 'eq.testnet');
    walletQuery.searchParams.set('limit', '1');
    const walletResponse = await checkedFetch(walletQuery.toString(), { headers: userHeaders(config, authorization) });
    if (!walletResponse.ok) return reply(res, 502, { message: 'No se pudo comprobar la billetera vinculada.' });
    const wallets = await walletResponse.json();
    if (!Array.isArray(wallets)) return reply(res, 502, { message: 'No se pudo comprobar la billetera vinculada.' });
    // A Business wallet is deliberately NOT an ayn_wallets personal row; its address is immutable
    // and belongs to the logged-in merchant's ayn_businesses profile.
    let linked = wallets[0] || null;
    if (!linked) {
      const businessQuery = new URL(config.url + '/rest/v1/ayn_businesses');
      businessQuery.searchParams.set('select', 'id,verified_at');
      businessQuery.searchParams.set('user_id', 'eq.' + user.id);
      businessQuery.searchParams.set('wallet_address', 'eq.' + address);
      businessQuery.searchParams.set('limit', '1');
      const businessResponse = await checkedFetch(businessQuery.toString(), { headers: userHeaders(config, authorization) });
      if (!businessResponse.ok) return reply(res, 502, { message: 'No se pudo comprobar la billetera comercial.' });
      const businesses = await businessResponse.json();
      if (!Array.isArray(businesses)) return reply(res, 502, { message: 'No se pudo comprobar la billetera comercial.' });
      linked = businesses[0] || null;
    }
    if (!linked) return reply(res, 403, { message: 'Vincula esta direccion a tu cuenta o negocio antes de verificarla.' });
    if (linked.verified_at) return reply(res, 200, { status: 'verified', message: 'Esta billetera ya esta verificada.' });

    // An address can be verified by one account only (partial unique index); fail early with a clear error.
    const claimQuery = new URL(config.url + '/rest/v1/ayn_wallets');
    claimQuery.searchParams.set('select', 'id');
    claimQuery.searchParams.set('public_key', 'eq.' + address);
    claimQuery.searchParams.set('network', 'eq.testnet');
    claimQuery.searchParams.set('verified_at', 'not.is.null');
    claimQuery.searchParams.set('user_id', 'neq.' + user.id);
    claimQuery.searchParams.set('limit', '1');
    const claimResponse = await checkedFetch(claimQuery.toString(), { headers: serviceHeaders(config) });
    if (!claimResponse.ok) return reply(res, 502, { message: 'No se pudo preparar la verificacion.' });
    const claims = await claimResponse.json();
    if (!Array.isArray(claims)) return reply(res, 502, { message: 'No se pudo preparar la verificacion.' });
    if (claims.length > 0) return reply(res, 409, { message: 'Esta direccion ya esta verificada en otra cuenta.' });
    const businessClaimQuery = new URL(config.url + '/rest/v1/ayn_businesses');
    businessClaimQuery.searchParams.set('select', 'id');
    businessClaimQuery.searchParams.set('wallet_address', 'eq.' + address);
    businessClaimQuery.searchParams.set('verified_at', 'not.is.null');
    businessClaimQuery.searchParams.set('user_id', 'neq.' + user.id);
    businessClaimQuery.searchParams.set('limit', '1');
    const businessClaimsResponse = await checkedFetch(businessClaimQuery.toString(), { headers: serviceHeaders(config) });
    if (!businessClaimsResponse.ok) return reply(res, 502, { message: 'No se pudo preparar la verificacion.' });
    const businessClaims = await businessClaimsResponse.json();
    if (!Array.isArray(businessClaims)) return reply(res, 502, { message: 'No se pudo preparar la verificacion.' });
    if (businessClaims.length > 0) return reply(res, 409, { message: 'Esta direccion ya esta verificada en otra cuenta.' });

    const challenge = createChallenge({ domain, account: accountLabel(user.email, user.id), userId: user.id, address });
    const id = randomUUID();
    // created_at is left to the database default (now()); verify-wallet compares it with Issued At.
    const insert = await checkedFetch(config.url + '/rest/v1/ayn_wallet_challenges', {
      method: 'POST',
      headers: serviceHeaders(config, { 'Content-Type': 'application/json', Prefer: 'return=minimal' }),
      body: JSON.stringify({
        id, user_id: user.id, public_key: address, nonce_hash: challenge.nonceHash, expires_at: challenge.expiresAt,
      }),
    });
    if (!insert.ok) {
      if (await isRateLimitError(insert)) return reply(res, 429, { message: 'Demasiados intentos de verificacion. Espera unos minutos.' });
      return reply(res, 502, { message: 'No se pudo preparar la verificacion.' });
    }
    return reply(res, 201, { status: 'challenge', challengeId: id, message: challenge.message, expiresAt: challenge.expiresAt });
  } catch {
    return reply(res, 502, { message: 'No se pudo conectar con el servicio de cuentas. Intenta nuevamente.' });
  }
}
