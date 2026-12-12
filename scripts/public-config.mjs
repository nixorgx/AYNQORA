import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

export function loadPublicConfig(root) {
  const file = resolve(root, '.env.local');
  if (existsSync(file) && typeof process.loadEnvFile === 'function') {
    process.loadEnvFile(file);
  }
  const key = process.env.SUPABASE_PUBLISHABLE_KEY || '';
  if (key.startsWith('sb_secret_') || process.env.SUPABASE_SERVICE_ROLE_KEY === key && key !== '') {
    throw new Error('Nunca uses una clave secreta o service_role en el frontend.');
  }
  // El projectId de WalletConnect es público; se ignora si no tiene el formato de Reown (32 hex).
  const wcId = (process.env.WALLETCONNECT_PROJECT_ID || '').trim();
  const config = {
    supabaseUrl: process.env.SUPABASE_URL || '',
    supabasePublishableKey: key,
    walletConnectProjectId: /^[a-f0-9]{32}$/i.test(wcId) ? wcId : '',
  };
  // Optional public overrides for pricing (contract ids and a manual rate are not secrets).
  if (process.env.REFLECTOR_CONTRACT) config.reflectorContract = process.env.REFLECTOR_CONTRACT;
  if (process.env.USD_BOB_RATE) config.usdToBobRate = process.env.USD_BOB_RATE;
  // Optional override of Circle's USDC Testnet issuer (public account id, not a secret). Default lives in src/utils.js.
  if (process.env.USDC_ISSUER) config.usdcIssuer = process.env.USDC_ISSUER;
  // The Trustless Work API key is server-only (Vercel Functions). Abort if it would leak into window.AYNQORA_CONFIG.
  const twKey = process.env.TRUSTLESS_WORK_API_KEY || '';
  if (twKey && Object.values(config).some(value => String(value).includes(twKey))) {
    throw new Error('Nunca expongas TRUSTLESS_WORK_API_KEY en el frontend.');
  }
  return config;
}
export function toConfigJavaScript(config) {
  return `window.AYNQORA_CONFIG = ${JSON.stringify(config).replace(/</g, '\\u003c')};\n`;
}
