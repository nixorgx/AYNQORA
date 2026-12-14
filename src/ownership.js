// Browser client for wallet ownership proof: request challenge -> SEP-53 signMessage in the wallet -> verify.
import { isPublicKey, PASS_PHRASE } from './utils.js';
import { connectTestnetWallet } from './wallet.js';
import { getActiveWalletApi } from './wallet-kit.js';

const REQUEST_TIMEOUT_MS = 20000;

function bytesFromString(text) {
  if (/^[a-f0-9]{128}$/i.test(text)) return Uint8Array.from(text.toLowerCase().match(/../g), h => parseInt(h, 16));
  if (!/^[A-Za-z0-9+/_-]{86}(?:==)?$/.test(text)) return null;
  try {
    const binary = globalThis.atob(text.replace(/-/g, '+').replace(/_/g, '/').slice(0, 86) + '==');
    return Uint8Array.from(binary, c => c.charCodeAt(0));
  } catch { return null; }
}

/**
 * Normalizes the wallet's signMessage output (base64/base64url string, hex, Buffer JSON or bytes)
 * to canonical padded base64, the only form the server accepts.
 */
export function normalizeSignature(value) {
  let bytes = null;
  if (typeof value === 'string') bytes = bytesFromString(value.trim());
  else if (value?.type === 'Buffer' && Array.isArray(value.data)) bytes = Uint8Array.from(value.data);
  else if (value instanceof Uint8Array) bytes = value;
  else if (value instanceof ArrayBuffer) bytes = new Uint8Array(value);
  if (!bytes || bytes.length !== 64) return '';
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return globalThis.btoa(binary);
}

/**
 * Reads the Domain/Address lines of a challenge so the client can refuse to sign a message
 * bound to another site or address (defense against a tampered or phishing challenge).
 */
export function challengeSummary(message) {
  const lines = String(message || '').split('\n');
  const field = label => (lines.find(line => line.startsWith(label + ': ')) || '').slice(label.length + 2);
  return { domain: field('Domain'), account: field('Account'), address: field('Address') };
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

export async function requestWalletChallenge(address, token, fetcher = fetch, expectedDomain = '') {
  if (!isPublicKey(address)) throw new Error('Dirección pública no válida.');
  const result = await postJson('/api/wallet-challenge', token, { address }, fetcher);
  if (result.status === 'verified') return result;
  if (result.status !== 'challenge' || typeof result.challengeId !== 'string' || typeof result.message !== 'string') {
    throw new Error('El servidor devolvió un desafío no válido.');
  }
  const summary = challengeSummary(result.message);
  if (summary.address !== address) throw new Error('El desafío no corresponde a esta dirección.');
  if (expectedDomain && summary.domain !== String(expectedDomain).toLowerCase()) {
    throw new Error('El desafío pertenece a otro dominio. No lo firmes.');
  }
  return result;
}

const LEGACY_NO_SIGN_MESSAGE = 'Tu billetera no permite firmar mensajes. Actualiza Varial.';
const kitNoSignMessage = name => `La billetera ${name || 'activa'} no permite firmar mensajes, necesarios para verificar la propiedad. Conecta Varial o LOBSTR con «Conectar billetera».`;
const looksUnsupported = error => error?.code === -3 || /not support|unsupported|no permite firmar|no admite/i.test(String(error?.message || ''));

/**
 * Why `api` cannot prove ownership, as a translatable message; '' when it can or when no wallet is connected yet
 * (the flow then opens the wallet selector first). Lets the UI warn before offering the verification.
 */
export function signMessageProblem(api = getActiveWalletApi()) {
  if (!api) return '';
  if (typeof api.signMessage !== 'function') return LEGACY_NO_SIGN_MESSAGE;
  if (api.supportsSignMessage === false) return kitNoSignMessage(api.walletName);
  return '';
}

export async function signOwnershipChallenge(message, address, api = getActiveWalletApi()) {
  if (!api) throw new Error('Instala y desbloquea Varial (antes Freighter).');
  const problem = signMessageProblem(api);
  if (problem) throw new Error(problem);
  const connected = await connectTestnetWallet(api);
  if (connected !== address) throw new Error('La cuenta activa en la billetera no coincide con la dirección vinculada.');
  let response;
  try {
    response = await api.signMessage(message, { networkPassphrase: PASS_PHRASE, address });
  } catch (error) {
    if (looksUnsupported(error)) throw new Error(kitNoSignMessage(api.walletName));
    throw error;
  }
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
export async function proveWalletOwnership({ address, token, api = getActiveWalletApi(), fetcher = fetch, expectedDomain = '' }) {
  const challenge = await requestWalletChallenge(address, token, fetcher, expectedDomain);
  if (challenge.status === 'verified') return challenge;
  const signature = await signOwnershipChallenge(challenge.message, address, api);
  return submitWalletProof({ challengeId: challenge.challengeId, address, message: challenge.message, signature }, token, fetcher);
}
