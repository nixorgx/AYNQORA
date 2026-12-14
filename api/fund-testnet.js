const STELLAR_TESTNET = 'https://horizon-testnet.stellar.org';
const FRIENDBOT = 'https://friendbot.stellar.org';
const ADDRESS_PATTERN = /^G[A-Z2-7]{55}$/;

function reply(res, status, payload) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.end(JSON.stringify(payload));
}

async function checkedFetch(url, options = {}, timeoutMs = 8000) {
  return fetch(url, { ...options, signal: AbortSignal.timeout(timeoutMs) });
}

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return reply(res, 405, { message: 'Metodo no permitido.' });
  }

  const origin = req.headers?.origin;
  if (origin) {
    try {
      const site = new URL(origin);
      const host = String(req.headers?.['x-forwarded-host'] || req.headers?.host || '');
      if (site.protocol !== 'https:' && site.hostname !== 'localhost' && site.hostname !== '127.0.0.1') {
        return reply(res, 403, { message: 'Origen no permitido.' });
      }
      if (site.host !== host) return reply(res, 403, { message: 'Origen no permitido.' });
    } catch {
      return reply(res, 403, { message: 'Origen no permitido.' });
    }
  }
  if (Number(req.headers?.['content-length'] || 0) > 1024) {
    return reply(res, 413, { message: 'Solicitud demasiado grande.' });
  }

  let data = req.body;
  try {
    if (Buffer.isBuffer(data)) data = data.toString('utf8');
    if (typeof data === 'string') data = JSON.parse(data);
  } catch { return reply(res, 400, { message: 'Solicitud JSON no valida.' }); }
  const address = String(data?.address || '').trim();
  if (!ADDRESS_PATTERN.test(address)) return reply(res, 400, { message: 'Direccion Stellar no valida.' });

  const authorization = String(req.headers?.authorization || '');
  if (!/^Bearer [A-Za-z0-9._~-]{20,}$/.test(authorization)) {
    return reply(res, 401, { message: 'Inicia sesion para solicitar fondos de prueba.' });
  }

  const supabaseUrl = String(process.env.SUPABASE_URL || '').replace(/\/$/, '');
  const publishableKey = String(process.env.SUPABASE_PUBLISHABLE_KEY || '');
  if (!/^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(supabaseUrl) ||
      !(publishableKey.startsWith('sb_publishable_') || publishableKey.startsWith('eyJ'))) {
    return reply(res, 503, { message: 'La conexion de cuentas no esta disponible.' });
  }

  const headers = { Authorization: authorization, apikey: publishableKey, Accept: 'application/json' };
  try {
    const userResponse = await checkedFetch(supabaseUrl + '/auth/v1/user', { headers });
    if (!userResponse.ok) return reply(res, 401, { message: 'La sesion no es valida. Vuelve a iniciar sesion.' });
    const user = await userResponse.json();
    if (!/^[0-9a-f-]{36}$/i.test(String(user?.id || ''))) {
      return reply(res, 401, { message: 'No se pudo verificar la identidad.' });
    }

    const query = new URL(supabaseUrl + '/rest/v1/ayn_wallets');
    query.searchParams.set('select', 'id,verified_at');
    query.searchParams.set('user_id', 'eq.' + user.id);
    query.searchParams.set('public_key', 'eq.' + address);
    query.searchParams.set('network', 'eq.testnet');
    query.searchParams.set('verified_at', 'not.is.null');
    query.searchParams.set('limit', '1');
    const walletsResponse = await checkedFetch(query.toString(), { headers });
    if (!walletsResponse.ok) return reply(res, 502, { message: 'No se pudo comprobar la billetera vinculada.' });
    const wallets = await walletsResponse.json();
    // Only wallets whose ownership was proven via /api/verify-wallet can be funded (anti-abuse).
    if (!Array.isArray(wallets) || wallets.length === 0 || !wallets[0]?.verified_at) {
      return reply(res, 403, { message: 'Verifica la propiedad de esta billetera antes de solicitar fondos.' });
    }

    const accountUrl = STELLAR_TESTNET + '/accounts/' + encodeURIComponent(address);
    const accountResponse = await checkedFetch(accountUrl, { headers: { Accept: 'application/json' } });
    if (accountResponse.ok) {
      return reply(res, 200, { status: 'active', message: 'La cuenta ya esta activa. Friendbot solo activa cuentas nuevas.' });
    }
    if (accountResponse.status !== 404) {
      return reply(res, 502, { message: 'No se pudo comprobar el estado de la cuenta en Stellar. Intenta mas tarde.' });
    }

    const fundingResponse = await checkedFetch(FRIENDBOT + '/?addr=' + encodeURIComponent(address), {
      headers: { Accept: 'application/json' },
    }, 15000);
    if (!fundingResponse.ok) {
      if (fundingResponse.status === 400) {
        const confirmation = await checkedFetch(accountUrl, { headers: { Accept: 'application/json' } });
        if (confirmation.ok) {
          return reply(res, 200, { status: 'active', message: 'La cuenta ya ha sido activada en Stellar Testnet.' });
        }
      }
      return reply(res, fundingResponse.status === 429 ? 429 : 502, {
        message: fundingResponse.status === 429
          ? 'Friendbot esta ocupado. Intenta nuevamente en unos minutos.'
          : 'Friendbot no pudo activar esta cuenta. Verifica la direccion y vuelve a intentarlo mas tarde.',
      });
    }
    return reply(res, 202, { status: 'submitted', message: 'Solicitud enviada a Stellar Testnet. Estamos comprobando el saldo.' });
  } catch {
    return reply(res, 502, { message: 'No se pudo conectar con Stellar o con el servicio de cuentas. Intenta nuevamente.' });
  }
}
