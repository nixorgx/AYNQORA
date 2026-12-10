// Browser client for wallet ownership proof: request challenge -> SEP-53 signMessage in the wallet -> verify.
import { isPublicKey, PASS_PHRASE } from './utils.js';
import { connectTestnetWallet } from './wallet.js';

const REQUEST_TIMEOUT_MS = 20000;

/** Normalizes the wallet's signMessage output (base64 string, hex, Buffer JSON or bytes) to base64. */
export function normalizeSignature(value) {
  let bytes = null;
  if (typeof value === 'string') {
    const text = value.trim();
    if (/^[a-f0-9]{128}$/i.test(text)) return text;
    if (/^[A-Za-z0-9+/_-]{86}(?:==)?$/.test(text)) return text;
    return '';
  }
  if (value?.type === 'Buffer' && Array.isArray(value.data)) bytes = Uint8Array.from(value.data);
  else if (value instanceof Uint8Array) bytes = value;
  else if (value instanceof ArrayBuffer) bytes = new Uint8Array(value);
  if (!bytes || bytes.length !== 64) return '';
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return globalThis.btoa(binary);
}

async function postJson(url, token, body, fetcher) {
  if (!token || typeof token !== 'string') throw new Error('Inicia sesión para verificar tu billetera.');
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const response = await fetcher(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    let result;
    try { result = await response.json(); } catch { result = null; }
    if (!response.ok) throw new Error(result?.message || 'No se pudo verificar la billetera.');
    return result || {};
  } catch (error) {
    if (error?.name === 'AbortError') throw new Error('El servidor tardó demasiado en responder. Intenta de nuevo.');
    throw error;
  } finally { clearTimeout(timeout); }
}

export async function requestWalletChallenge(address, token, fetcher = fetch) {
  if (!isPublicKey(address)) throw new Error('Dirección pública no válida.');
  const result = await postJson('/api/wallet-challenge', token, { address }, fetcher);
  if (result.status === 'verified') return result;
  if (result.status !== 'challenge' || typeof result.challengeId !== 'string' || typeof result.message !== 'string') {
    throw new Error('El servidor devolvió un desafío no válido.');
  }
  return result;
}

export async function signOwnershipChallenge(message, address, api = globalThis.freighterApi) {
  if (!api || typeof api.signMessage !== 'function') throw new Error('Tu billetera no permite firmar mensajes. Actualiza Varial.');
  const connected = await connectTestnetWallet(api);
  if (connected !== address) throw new Error('La cuenta activa en la billetera no coincide con la dirección vinculada.');
  const response = await api.signMessage(message, { networkPassphrase: PASS_PHRASE, address });
  if (response?.error) throw new Error(response.error.message || 'La firma fue rechazada.');
  if (response?.signerAddress && response.signerAddress !== address) throw new Error('La billetera firmó con otra cuenta.');
  const signature = normalizeSignature(response?.signedMessage);
  if (!signature) throw new Error('La billetera no devolvió una firma válida.');
  return signature;
}

export async function submitWalletProof({ challengeId, address, message, signature }, token, fetcher = fetch) {
  const result = await postJson('/api/verify-wallet', token, { challengeId, address, message, signature }, fetcher);
  if (result.status !== 'verified') throw new Error('No se pudo verificar la billetera.');
  return result;
}

/** Full flow. Returns { status: 'verified', verifiedAt? }. */
export async function proveWalletOwnership({ address, token, api = globalThis.freighterApi, fetcher = fetch }) {
  const challenge = await requestWalletChallenge(address, token, fetcher);
  if (challenge.status === 'verified') return challenge;
  const signature = await signOwnershipChallenge(challenge.message, address, api);
  return submitWalletProof({ challengeId: challenge.challengeId, address, message: challenge.message, signature }, token, fetcher);
}
