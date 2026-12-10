import { HORIZON_ROOT, isPublicKey } from './utils.js';

export async function requestTestnetFunding(address, accessToken, fetcher = fetch) {
  if (!isPublicKey(address)) throw new Error('Vincula una direccion publica Stellar valida.');
  if (!accessToken || typeof accessToken !== 'string') throw new Error('Inicia sesion antes de solicitar XLM de Testnet.');
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 25000);
  try {
    const response = await fetcher('/api/fund-testnet', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + accessToken },
      body: JSON.stringify({ address }),
      signal: controller.signal,
    });
    let result;
    try { result = await response.json(); } catch { result = null; }
    if (!response.ok || !['active', 'submitted'].includes(result?.status)) {
      throw new Error(result?.message || 'No se pudo solicitar fondos de Testnet.');
    }
    return result;
  } catch (error) {
    if (error?.name === 'AbortError') throw new Error('La solicitud a Friendbot tardo demasiado. Actualiza el saldo antes de reintentar.');
    throw error;
  } finally { clearTimeout(timeout); }
}

export async function waitForTestnetAccount(address, fetcher = fetch, delay = ms => new Promise(done => setTimeout(done, ms)), attempts = 6) {
  if (!isPublicKey(address)) throw new Error('Direccion Stellar no valida.');
  for (let i = 0; i < attempts; i++) {
    let response;
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 7000);
      try { response = await fetcher(HORIZON_ROOT + '/accounts/' + encodeURIComponent(address), { signal: controller.signal }); }
      finally { clearTimeout(timeout); }
    } catch {
      if (i === attempts - 1) return false;
      await delay(1250);
      continue;
    }
    if (response.ok) return true;
    if (response.status !== 404) return false;
    if (i < attempts - 1) await delay(1250);
  }
  return false;
}
