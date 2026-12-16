import { getLanguage, localeTag, LOCALE_TAGS } from './locale.js';

export const PASS_PHRASE = 'Test SDF Network ; September 2015';
export const EXPLORER_ROOT = 'https://stellar.expert/explorer/testnet';
export const HORIZON_ROOT = 'https://horizon-testnet.stellar.org';

export const USDC_CODE = 'USDC';
// Circle's USDC issuer on Stellar Testnet, from https://developers.circle.com/stablecoins/usdc-contract-addresses
// ("Stellar Testnet"). Testnet can be reset, so build-time USDC_ISSUER overrides it via window.AYNQORA_CONFIG.usdcIssuer.
export const USDC_TESTNET_ISSUER = 'GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5';

export function getUsdcIssuer(config = globalThis.AYNQORA_CONFIG) {
  const override = config?.usdcIssuer;
  const issuer = String(override == null || override === '' ? USDC_TESTNET_ISSUER : override).trim();
  if (!isPublicKey(issuer)) throw new Error('El emisor de USDC no est\u00e1 configurado o no es v\u00e1lido. Define USDC_ISSUER al compilar.');
  return issuer;
}

// XLM (native) or USDC from the configured issuer; every other asset or issuer is rejected.
export function assertSupportedAsset(assetCode = 'XLM', assetIssuer = '', config) {
  if (assetCode === 'XLM') {
    if (assetIssuer) throw new Error('Emisor inesperado para XLM.');
    return;
  }
  if (assetCode !== USDC_CODE) throw new Error('Solo se admiten XLM y USDC de Stellar Testnet.');
  if (assetIssuer !== getUsdcIssuer(config)) throw new Error('El emisor del USDC no coincide con el emisor oficial de Testnet.');
}

// Matches a Horizon payment operation against an expected asset (strict for XLM: must be native).
export function paymentMatchesAsset(op, assetCode, assetIssuer) {
  if (assetCode === 'XLM') return op.asset_type === 'native';
  return op.asset_type !== 'native' && op.asset_code === assetCode && op.asset_issuer === assetIssuer;
}


export function isPublicKey(value) {
  return /^G[A-Z2-7]{55}$/.test(String(value || '').trim());
}

export function isTransactionHash(value) {
  return /^[a-f\d]{64}$/i.test(String(value || '').trim());
}

// Largest amount of a payment request: the CHECK (amount <= 9999999999) on ayn_payment_requests.
export const MAX_AMOUNT = '9999999999';

/** True when a plain decimal text is above MAX_AMOUNT (only possible with ten integer digits and a non-zero fraction). */
export function exceedsMaxAmount(text) {
  const [whole, fraction = ''] = String(text ?? '').split('.');
  return whole.replace(/^0+(?=\d)/, '').length > MAX_AMOUNT.length
    || (whole === MAX_AMOUNT && /[1-9]/.test(fraction));
}

export function cleanAmount(input) {
  const value = String(input ?? '').trim();
  if (!/^(?:0|[1-9]\d{0,9})(?:\.\d{1,7})?$/.test(value)) return null;
  if (!(Number(value) > 0) || !Number.isFinite(Number(value))) return null;
  if (exceedsMaxAmount(value)) return null;
  return value;
}

/** Optional ISO deadline: must be a future date; returns it normalized, or '' when none was given. */
export function normalizeExpiry(expiresAt,nowMs=Date.now()) {
  if(!expiresAt) return '';
  const ms=Date.parse(expiresAt);
  if(!Number.isFinite(ms)||ms<=nowMs) throw new Error('La caducidad de la solicitud no es válida.');
  return new Date(ms).toISOString();
}
/** Cuts by code points so surrogate pairs (emoji) are never split. */
export function truncate(value, max) {
  return Array.from(String(value ?? '')).slice(0, max).join('');
}
export function shorten(value, before = 7, after = 5) {
  const chars = Array.from(String(value ?? ''));
  if (!chars.length) return '\u2014';
  if (chars.length <= before + after + 3) return chars.join('');
  return `${chars.slice(0, before).join('')}\u2026${after ? chars.slice(-after).join('') : ''}`;
}
const PLURALS = new Intl.PluralRules('es');
/** "1 cobro" / "3 cobros": singular only when Intl says "one". */
export function countLabel(count, one, other) {
  return `${count} ${PLURALS.select(count) === 'one' ? one : other}`;
}
/** Texts present now that were not announced before (trimmed, unique, non-empty). */
export function newAnnouncements(previous, current) {
  const seen = new Set(previous);
  const out = [];
  for (const raw of current) {
    const text = String(raw ?? '').trim();
    if (text && !seen.has(text)) { seen.add(text); out.push(text); }
  }
  return out;
}
/** Adds an id to an aria-describedby token list without duplicating it. */
export function mergeDescribedBy(existing, id) {
  const tokens = String(existing ?? '').split(/\s+/).filter(Boolean);
  return (tokens.includes(id) ? tokens : [...tokens, id]).join(' ');
}
export const TOAST_MIN_MS = 3600;
export const TOAST_MAX_MS = 10000;
const TOAST_MS_PER_CHAR = 60;
/** Reading time grows with the message; long errors stay up to 10 s. */
export function toastDuration(text) {
  const length = String(text ?? '').length;
  return Math.min(TOAST_MAX_MS, Math.max(TOAST_MIN_MS, length * TOAST_MS_PER_CHAR));
}

export function amountToUnits(value) {
  const clean = cleanAmount(value);
  if (!clean) return null;
  const [whole, fraction = ''] = clean.split('.');
  return BigInt(whole) * 10000000n + BigInt(fraction.padEnd(7,'0'));
}

export { LOCALE_TAGS, localeTag };

// The language argument may be a language code ('en') or a BCP-47 tag ('en-US').
const resolveTag = lang => String(lang || '').includes('-') ? String(lang) : localeTag(lang);

const DECIMAL_TEXT = /^(\d+)(?:\.(\d+))?$/;
// Formats a plain decimal string without going through Number (a double cannot hold 9999999999.9999999).
// Returns null when the text is not a plain decimal or when digits beyond `max` would have to be rounded.
function formatDecimalText(text, min, max, tag) {
  const match = DECIMAL_TEXT.exec(text);
  if (!match) return null;
  let fraction = match[2] || '';
  if (fraction.length > max) {
    if (/[1-9]/.test(fraction.slice(max))) return null;
    fraction = fraction.slice(0, max);
  }
  fraction = fraction.replace(/0+$/, '').padEnd(min, '0');
  const whole = new Intl.NumberFormat(tag, {maximumFractionDigits: 0}).format(BigInt(match[1]));
  if (!fraction) return whole;
  const decimal = new Intl.NumberFormat(tag).formatToParts(1.1).find(part => part.type === 'decimal')?.value || '.';
  return whole + decimal + fraction;
}

/** Strings are formatted exactly (integer part via BigInt, fraction as text); numbers go through Intl as before. */
export function formatAmount(value, min = 2, max = 7, lang = getLanguage()) {
  if (typeof value === 'string') {
    const exact = formatDecimalText(value.trim(), min, max, resolveTag(lang));
    if (exact !== null) return exact;
  }
  const number = Number(value);
  if (!Number.isFinite(number)) return '\u2014';
  return new Intl.NumberFormat(resolveTag(lang), {minimumFractionDigits: min, maximumFractionDigits: max}).format(number);
}

export function formatDate(value, lang = getLanguage()) {
  if (!value) return '\u2014';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '\u2014';
  return new Intl.DateTimeFormat(resolveTag(lang), {day:'2-digit',month:'short',hour:'2-digit',minute:'2-digit'}).format(date);
}

/** Local clock time (hh:mm) of a timestamp in milliseconds; an em dash when it is not a valid date. */
export function formatTime(valueMs, lang = getLanguage()) {
  const date = new Date(Number(valueMs));
  if (!Number.isFinite(date.getTime())) return '\u2014';
  return new Intl.DateTimeFormat(resolveTag(lang), {hour:'2-digit',minute:'2-digit'}).format(date);
}

/** Human label for a request deadline; phrases are Spanish i18n keys. Null when the date is invalid. */
export function describeExpiry(expiresAt, nowMs = Date.now()) {
  const expiry = Date.parse(expiresAt);
  if (!Number.isFinite(expiry)) return null;
  const diff = expiry - nowMs;
  if (diff <= 0) return {expired:true, label:'Vencida'};
  const days = Math.floor(diff / 86400000);
  if (days >= 1) return {expired:false, label:`Vence en ${days} d`};
  const hours = Math.floor(diff / 3600000);
  if (hours >= 1) return {expired:false, label:`Vence en ${hours} h`};
  const minutes = Math.ceil(diff / 60000);
  return {expired:false, label: minutes <= 1 ? 'Vence en menos de 1 min' : `Vence en ${minutes} min`};
}

export function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, char => ({
    '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'
  })[char]);
}

export function makePaymentUri({ address, amount, memo = '', assetCode = 'XLM', assetIssuer = '' }) {
  if (!isPublicKey(address)) throw new Error('Direcci\u00f3n Stellar no v\u00e1lida.');
  const clean = cleanAmount(amount);
  if (!clean) throw new Error('Introduce un monto mayor a cero con hasta siete decimales.');
  if (!/^[A-Z0-9]{1,12}$/.test(assetCode)) throw new Error('Activo no v\u00e1lido.');
  if (assetCode !== 'XLM' && !isPublicKey(assetIssuer)) throw new Error('El activo requiere un emisor v\u00e1lido.');
  if (String(memo).length > 28) throw new Error('La referencia admite hasta 28 caracteres.');
  const params = new URLSearchParams({ destination:address, amount:clean });
  if (assetCode !== 'XLM') {
    params.set('asset_code',assetCode);
    params.set('asset_issuer',assetIssuer);
  }
  if (memo) {
    params.set('memo',memo);
    params.set('memo_type','MEMO_TEXT');
  }
  params.set('network_passphrase',PASS_PHRASE);
  return `web+stellar:pay?${params.toString()}`;
}

export function classifyPayment(op, address) {
  const incoming = op.to === address;
  const outgoing = op.from === address;
  const asset = op.asset_type === 'native' ? 'XLM' : op.asset_code || '?';
  return {
    id: String(op.id || ''),
    hash: String(op.transaction_hash || ''),
    direction: incoming ? 'received' : outgoing ? 'sent' : 'other',
    other: incoming ? op.from : op.to,
    amount: String(op.amount || ''),
    asset,
    issuer: op.asset_issuer || '',
    timestamp: op.created_at || '',
    type: op.type || '',
  };
}

export function deriveBalances(account) {
  return (account?.balances || []).filter(b => b.asset_type === 'native' || b.asset_code).map(b => ({
    code:b.asset_type === 'native' ? 'XLM' : b.asset_code,
    amount:String(b.balance),
    issuer:b.asset_type === 'native' ? '' : b.asset_issuer || '',
  }));
}

export function explorerTx(hash) { return `${EXPLORER_ROOT}/tx/${encodeURIComponent(hash)}`; }
export function explorerAccount(key) { return `${EXPLORER_ROOT}/account/${encodeURIComponent(key)}`; }

export function uniqueRequestId() {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();

  return `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

export function makeMemo(id) {

  return 'AQ' + id.replace(/[^a-zA-Z0-9]/g,'').slice(0,17).toUpperCase();
}
