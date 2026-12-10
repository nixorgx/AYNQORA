// POST /api/wallet-challenge  { address }
// Issues a single-use, 5-minute ownership challenge for a wallet the caller has linked.
// Only sha256(nonce) is stored (service_role only table ayn_wallet_challenges).
import { randomUUID } from 'node:crypto';
import { reply, checkedFetch, preflight, bearerFrom, serverConfig, serviceHeaders, userHeaders, authenticate, expectedDomain } from './_lib/server.js';
import { createChallenge, isValidStellarPublicKey, CHALLENGE_RATE_LIMIT, CHALLENGE_RATE_WINDOW_MS } from './_lib/wallet-ownership.js';

const MAX_BODY_BYTES = 1024;

export default async function handler(req, res) {
  const pre = preflight(req, MAX_BODY_BYTES);
  if (pre.error) {
    if (pre.allow) res.setHeader('Allow', pre.allow);
    return reply(res, pre.error[0], { message: pre.error[1] });
  }
  const address = String(pre.body.address || '').trim();
  if (!isValidStellarPublicKey(address)) return reply(res, 400, { message: 'Direccion Stellar no valida.' });

  const authorization = bearerFrom(req);
  if (!authorization) return reply(res, 401, { message: 'Inicia sesion para verificar tu billetera.' });

  const config = serverConfig();
  const domain = expectedDomain(req);
  if (!config || !domain) return reply(res, 503, { message: 'La verificacion de billeteras no esta disponible.' });

  try {
    const userId = await authenticate(config, authorization);
    if (!userId) return reply(res, 401, { message: 'La sesion no es valida. Vuelve a iniciar sesion.' });

    // Ownership of the row is enforced by RLS with the caller's own JWT.
    const walletQuery = new URL(config.url + '/rest/v1/ayn_wallets');
    walletQuery.searchParams.set('select', 'id,verified_at');
    walletQuery.searchParams.set('user_id', 'eq.' + userId);
    walletQuery.searchParams.set('public_key', 'eq.' + address);
    walletQuery.searchParams.set('network', 'eq.testnet');
    walletQuery.searchParams.set('limit', '1');
    const walletResponse = await checkedFetch(walletQuery.toString(), { headers: userHeaders(config, authorization) });
    if (!walletResponse.ok) return reply(res, 502, { message: 'No se pudo comprobar la billetera vinculada.' });
    const wallets = await walletResponse.json();
    if (!Array.isArray(wallets) || wallets.length === 0) {
      return reply(res, 403, { message: 'Vincula esta direccion a tu cuenta antes de verificarla.' });
    }
    if (wallets[0].verified_at) return reply(res, 200, { status: 'verified', message: 'Esta billetera ya esta verificada.' });

    const since = new Date(Date.now() - CHALLENGE_RATE_WINDOW_MS).toISOString();
    const recentQuery = new URL(config.url + '/rest/v1/ayn_wallet_challenges');
    recentQuery.searchParams.set('select', 'id');
    recentQuery.searchParams.set('user_id', 'eq.' + userId);
    recentQuery.searchParams.set('created_at', 'gt.' + since);
    recentQuery.searchParams.set('limit', String(CHALLENGE_RATE_LIMIT));
    const recentResponse = await checkedFetch(recentQuery.toString(), { headers: serviceHeaders(config) });
    if (!recentResponse.ok) return reply(res, 502, { message: 'No se pudo preparar la verificacion.' });
    const recent = await recentResponse.json();
    if (!Array.isArray(recent) || recent.length >= CHALLENGE_RATE_LIMIT) {
      return reply(res, 429, { message: 'Demasiados intentos de verificacion. Espera unos minutos.' });
    }

    const challenge = createChallenge({ domain, userId, address });
    const id = randomUUID();
    const insert = await checkedFetch(config.url + '/rest/v1/ayn_wallet_challenges', {
      method: 'POST',
      headers: serviceHeaders(config, { 'Content-Type': 'application/json', Prefer: 'return=minimal' }),
      body: JSON.stringify({
        id, user_id: userId, public_key: address, nonce_hash: challenge.nonceHash,
        created_at: challenge.issuedAt, expires_at: challenge.expiresAt,
      }),
    });
    if (!insert.ok) return reply(res, 502, { message: 'No se pudo preparar la verificacion.' });
    return reply(res, 201, { status: 'challenge', challengeId: id, message: challenge.message, expiresAt: challenge.expiresAt });
  } catch {
    return reply(res, 502, { message: 'No se pudo conectar con el servicio de cuentas. Intenta nuevamente.' });
  }
}
