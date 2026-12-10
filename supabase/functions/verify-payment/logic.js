// Pure verification logic shared by the verify-payment Edge Function (Deno)
// and the Node test suite. Plain ESM JavaScript so both runtimes import it
// without a TypeScript toolchain. No I/O, no globals.

export const STROOPS_PER_UNIT = 10000000n;
export const CLOCK_SKEW_MS = 120000;
export const RATE_LIMIT_WINDOW_MS = 60000;
export const RATE_LIMIT_MAX = 8;
export const PRODUCTION_ORIGIN = 'https://aynqora.vercel.app';

const UUID_PATTERN = /^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
const HASH_PATTERN = /^[a-f0-9]{64}$/;
const DECIMAL_PATTERN = /^(0|[1-9]\d{0,9})(\.\d{1,7})?$/;
const ACCOUNT_PATTERN = /^G[A-Z2-7]{55}$/;
const ASSET_CODE_PATTERN = /^[A-Z0-9]{1,12}$/;
// Vercel preview deployments of the project: aynqora-<hash>-<scope>.vercel.app
// and aynqora-git-<branch>-<scope>.vercel.app. DNS labels are at most 63 chars.
const PREVIEW_ORIGIN_PATTERN = /^https:\/\/aynqora-[a-z0-9]+(?:-[a-z0-9]+)*\.vercel\.app$/;
const MAX_DNS_LABEL = 63;

/**
 * Converts a decimal string with at most 7 fractional digits into stroops.
 * Only strings are accepted: JS numbers can arrive in scientific notation
 * ("1e-7") or with binary rounding and must never be trusted for money.
 * @param {unknown} value
 * @returns {bigint|null}
 */
export function units(value) {
  if (typeof value !== 'string') return null;
  const str = value.trim();
  if (!DECIMAL_PATTERN.test(str)) return null;
  const [whole, fraction = ''] = str.split('.');
  return BigInt(whole) * STROOPS_PER_UNIT + BigInt(fraction.padEnd(7, '0'));
}

/**
 * Exact, positive amount equality on stroops.
 * @param {unknown} a
 * @param {unknown} b
 * @returns {boolean}
 */
export function amountsMatch(a, b) {
  const left = units(a);
  const right = units(b);
  return left !== null && right !== null && left > 0n && left === right;
}

/**
 * @param {unknown} body
 * @returns {{ok:true,id:string,hash:string}|{ok:false,id:string|null}}
 */
export function parseVerifyBody(body) {
  const source = body && typeof body === 'object' ? body : {};
  const rawId = typeof source.request_id === 'string' ? source.request_id : '';
  const rawHash = typeof source.transaction_hash === 'string' ? source.transaction_hash.toLowerCase() : '';
  const id = UUID_PATTERN.test(rawId) ? rawId.toLowerCase() : null;
  if (!id || !HASH_PATTERN.test(rawHash)) return { ok: false, id };
  return { ok: true, id, hash: rawHash };
}

/**
 * Validates the invoice row the function loaded from the database before it
 * is compared against the network. Any inconsistency means "reject".
 * @param {Record<string, unknown>} invoice
 * @returns {boolean}
 */
export function isWellFormedInvoice(invoice) {
  if (!invoice || typeof invoice !== 'object') return false;
  if (typeof invoice.wallet_address !== 'string' || !ACCOUNT_PATTERN.test(invoice.wallet_address)) return false;
  if (typeof invoice.asset_code !== 'string' || !ASSET_CODE_PATTERN.test(invoice.asset_code)) return false;
  if (typeof invoice.memo !== 'string' || invoice.memo.length === 0) return false;
  const amount = units(invoice.amount_text);
  if (amount === null || amount <= 0n) return false;
  if (invoice.asset_code === 'XLM') return invoice.asset_issuer === '' || invoice.asset_issuer == null;
  return typeof invoice.asset_issuer === 'string' && ACCOUNT_PATTERN.test(invoice.asset_issuer);
}

/**
 * @param {Record<string, unknown>} tx Horizon transaction record
 * @param {Record<string, unknown>} invoice
 * @returns {boolean}
 */
export function memoMatches(tx, invoice) {
  return tx?.memo_type === 'text' && typeof tx.memo === 'string' && tx.memo === invoice.memo;
}

/**
 * Transaction time must be inside [created - skew, expires]. Any unparsable
 * timestamp rejects (NaN comparisons would otherwise silently pass).
 * @param {unknown} txCreatedAt
 * @param {unknown} invoiceCreatedAt
 * @param {unknown} invoiceExpiresAt
 * @param {number} [skewMs]
 * @returns {boolean}
 */
export function isWithinWindow(txCreatedAt, invoiceCreatedAt, invoiceExpiresAt, skewMs = CLOCK_SKEW_MS) {
  const time = Date.parse(String(txCreatedAt ?? ''));
  const created = Date.parse(String(invoiceCreatedAt ?? ''));
  const expires = Date.parse(String(invoiceExpiresAt ?? ''));
  if (![time, created, expires].every(Number.isFinite)) return false;
  return time >= created - skewMs && time <= expires;
}

/**
 * Asset received by the operation (for payments and path payments Horizon
 * reports the destination asset in asset_type/asset_code/asset_issuer).
 * @param {Record<string, unknown>} op
 * @param {Record<string, unknown>} invoice
 * @returns {boolean}
 */
export function assetMatches(op, invoice) {
  if (invoice.asset_code === 'XLM') return op.asset_type === 'native' && op.asset_code == null;
  if (op.asset_type !== 'credit_alphanum4' && op.asset_type !== 'credit_alphanum12') return false;
  return op.asset_code === invoice.asset_code && op.asset_issuer === invoice.asset_issuer;
}

/**
 * True only if the operation alone pays exactly the invoice.
 * Accepted: payment, path_payment_strict_receive, create_account (XLM only).
 * @param {Record<string, unknown>} op Horizon operation record
 * @param {Record<string, unknown>} invoice row with amount_text
 * @param {string} hash transaction hash being verified (lowercase)
 * @returns {boolean}
 */
export function operationMatches(op, invoice, hash) {
  if (!op || typeof op !== 'object') return false;
  if (op.transaction_successful === false) return false;
  if (op.transaction_hash != null && String(op.transaction_hash).toLowerCase() !== hash) return false;
  switch (op.type) {
    case 'payment':
    case 'path_payment_strict_receive':
      return op.to === invoice.wallet_address && assetMatches(op, invoice) && amountsMatch(op.amount, invoice.amount_text);
    case 'create_account':
      return invoice.asset_code === 'XLM' && op.account === invoice.wallet_address &&
        amountsMatch(op.starting_balance, invoice.amount_text);
    default:
      return false;
  }
}

/**
 * @param {unknown} records
 * @param {Record<string, unknown>} invoice
 * @param {string} hash
 * @returns {boolean}
 */
export function anyOperationMatches(records, invoice, hash) {
  return Array.isArray(records) && records.some(op => operationMatches(op, invoice, hash));
}

/**
 * Production origin from configuration (the function reads AYNQORA_PRODUCTION_ORIGIN from Deno.env and passes it
 * here). Only a bare https origin (no path, port, wildcard or userinfo) is accepted; anything else falls back to
 * the default, so a bad value can never widen CORS.
 * @param {unknown} value
 * @returns {string}
 */
export function resolveProductionOrigin(value) {
  const text = typeof value === 'string' ? value.trim() : '';
  return /^https:\/\/[a-z0-9]+(?:[a-z0-9.-]*[a-z0-9])?$/.test(text) && !text.includes('..') && !text.includes('*')
    ? text : PRODUCTION_ORIGIN;
}

/**
 * Reflects the Origin only when it is on the allowlist; never "*".
 * @param {string|null|undefined} origin
 * @param {string} [productionOrigin] exact production origin (default: PRODUCTION_ORIGIN)
 * @returns {boolean}
 */
export function isAllowedOrigin(origin, productionOrigin = PRODUCTION_ORIGIN) {
  if (typeof origin !== 'string' || origin.length === 0) return false;
  if (origin === productionOrigin) return true;
  if (!PREVIEW_ORIGIN_PATTERN.test(origin)) return false;
  const host = origin.slice('https://'.length, -'.vercel.app'.length);
  return host.length <= MAX_DNS_LABEL;
}

/**
 * @param {string|null|undefined} origin
 * @param {string} [productionOrigin]
 * @returns {Record<string,string>}
 */
export function corsHeaders(origin, productionOrigin = PRODUCTION_ORIGIN) {
  const headers = {
    'Vary': 'Origin',
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-supabase-api-version',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
  };
  return isAllowedOrigin(origin, productionOrigin) ? { ...headers, 'Access-Control-Allow-Origin': origin } : headers;
}

/**
 * Rate limit decision after this request's event has been inserted, so the
 * count already includes it.
 * @param {number|null|undefined} countIncludingCurrent
 * @returns {boolean}
 */
export function isRateLimited(countIncludingCurrent) {
  if (typeof countIncludingCurrent !== 'number' || !Number.isFinite(countIncludingCurrent)) return true;
  return countIncludingCurrent > RATE_LIMIT_MAX;
}
