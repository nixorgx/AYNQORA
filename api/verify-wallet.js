// POST /api/verify-wallet  { challengeId, address, message, signature }
// Verifies a SEP-53 signature of a stored challenge and marks ayn_wallets.verified_at (server-only column).
// The challenge is consumed atomically BEFORE the signature check, so each challenge allows one attempt.
import {
  reply, checkedFetch, preflight, bearerFrom, serverConfig, serviceHeaders, authenticate, expectedDomain, DOMAIN_MISSING_MESSAGE,
} from './_lib/server.js';
import {
  isUuid, isOwnershipKey, parseChallengeMessage, evaluateChallenge, verifySep53Signature, accountLabel, MAX_MESSAGE_LENGTH,
} from './_lib/wallet-ownership.js';

const MAX_BODY_BYTES = 4096;
const REASON_MESSAGES = {
  not_found: 'El desafio no existe. Solicita uno nuevo.',
  wrong_user: 'El desafio no pertenece a tu cuenta.',
  wrong_address: 'El desafio no corresponde a esta direccion.',
  nonce_mismatch: 'El desafio no es valido. Solicita uno nuevo.',
  expiry_mismatch: 'El desafio no es valido. Solicita uno nuevo.',
  issued_mismatch: 'El desafio no es valido. Solicita uno nuevo.',
  used: 'Este desafio ya fue utilizado. Solicita uno nuevo.',
  expired: 'El desafio expiro. Solicita uno nuevo.',
};

export default async function handler(req, res) {
  const pre = preflight(req, MAX_BODY_BYTES);
  if (pre.error) {
    if (pre.allow) res.setHeader('Allow', pre.allow);
    return reply(res, pre.error[0], { message: pre.error[1] });
  }
  const challengeId = String(pre.body.challengeId || '');
  const address = String(pre.body.address || '').trim();
  const message = typeof pre.body.message === 'string' ? pre.body.message : '';
  const signature = typeof pre.body.signature === 'string' ? pre.body.signature : '';
  if (!isUuid(challengeId) || !isOwnershipKey(address) || !message || message.length > MAX_MESSAGE_LENGTH ||
      !signature || signature.length > 200) {
    return reply(res, 400, { message: 'Datos de verificacion no validos.' });
  }

  const authorization = bearerFrom(req);
  if (!authorization) return reply(res, 401, { message: 'Inicia sesion para verificar tu billetera.' });

  const config = serverConfig();
  if (!config) return reply(res, 503, { message: 'La verificacion de billeteras no esta disponible.' });
  const domain = expectedDomain(req);
  if (!domain) return reply(res, 503, { message: DOMAIN_MISSING_MESSAGE });

  try {
    const user = await authenticate(config, authorization);
    if (!user) return reply(res, 401, { message: 'La sesion no es valida. Vuelve a iniciar sesion.' });
    const userId = user.id;

    const parsed = parseChallengeMessage(message);
    if (!parsed || parsed.userId !== userId || parsed.address !== address || parsed.domain !== domain ||
        parsed.account !== accountLabel(user.email, userId)) {
      return reply(res, 400, { message: 'El mensaje firmado no corresponde a este desafio.' });
    }

    const challengeQuery = new URL(config.url + '/rest/v1/ayn_wallet_challenges');
    challengeQuery.searchParams.set('select', 'id,user_id,public_key,nonce_hash,created_at,expires_at,used_at');
    challengeQuery.searchParams.set('id', 'eq.' + challengeId);
    challengeQuery.searchParams.set('user_id', 'eq.' + userId);
    challengeQuery.searchParams.set('limit', '1');
    const challengeResponse = await checkedFetch(challengeQuery.toString(), { headers: serviceHeaders(config) });
    if (!challengeResponse.ok) return reply(res, 502, { message: 'No se pudo comprobar el desafio.' });
    const rows = await challengeResponse.json();
    const now = Date.now();
    const verdict = evaluateChallenge(Array.isArray(rows) ? rows[0] : null, {
      userId, address, nonce: parsed.nonce, issuedAt: parsed.issuedAt, expiresAt: parsed.expiresAt, now,
    });
    if (!verdict.ok) return reply(res, verdict.reason === 'expired' || verdict.reason === 'used' ? 410 : 400, { message: REASON_MESSAGES[verdict.reason] });

    // Atomic single-use consumption: only one concurrent request can flip used_at from null.
    const nowIso = new Date(now).toISOString();
    const consumeQuery = new URL(config.url + '/rest/v1/ayn_wallet_challenges');
    consumeQuery.searchParams.set('id', 'eq.' + challengeId);
    consumeQuery.searchParams.set('user_id', 'eq.' + userId);
    consumeQuery.searchParams.set('used_at', 'is.null');
    consumeQuery.searchParams.set('expires_at', 'gt.' + nowIso);
    const consume = await checkedFetch(consumeQuery.toString(), {
      method: 'PATCH',
      headers: serviceHeaders(config, { 'Content-Type': 'application/json', Prefer: 'return=representation' }),
      body: JSON.stringify({ used_at: nowIso }),
    });
    if (!consume.ok) return reply(res, 502, { message: 'No se pudo comprobar el desafio.' });
    const consumed = await consume.json();
    if (!Array.isArray(consumed) || consumed.length !== 1) return reply(res, 410, { message: REASON_MESSAGES.used });

    if (!verifySep53Signature(address, message, signature)) {
      return reply(res, 400, { message: 'La firma no es valida para esta direccion. Solicita un nuevo desafio.' });
    }

    const walletQuery = new URL(config.url + '/rest/v1/ayn_wallets');
    walletQuery.searchParams.set('user_id', 'eq.' + userId);
    walletQuery.searchParams.set('public_key', 'eq.' + address);
    walletQuery.searchParams.set('network', 'eq.testnet');
    const mark = await checkedFetch(walletQuery.toString(), {
      method: 'PATCH',
      headers: serviceHeaders(config, { 'Content-Type': 'application/json', Prefer: 'return=representation' }),
      body: JSON.stringify({ verified_at: nowIso }),
    });
    // 409 = partial unique index ayn_wallets_verified_public_key: another account verified it first.
    if (mark.status === 409) return reply(res, 409, { message: 'Esta direccion ya esta verificada en otra cuenta.' });
    if (!mark.ok) return reply(res, 502, { message: 'No se pudo registrar la verificacion.' });
    const updated = await mark.json();
    if (!Array.isArray(updated) || updated.length !== 1) {
      return reply(res, 409, { message: 'La billetera ya no esta vinculada a tu cuenta.' });
    }
    return reply(res, 200, { status: 'verified', verifiedAt: nowIso, message: 'Propiedad de la billetera verificada.' });
  } catch {
    return reply(res, 502, { message: 'No se pudo conectar con el servicio de cuentas. Intenta nuevamente.' });
  }
}
