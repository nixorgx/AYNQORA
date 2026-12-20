import { cleanAmount, amountToUnits, PASS_PHRASE } from './utils.js';

// Reflector (https://reflector.network) is a price oracle deployed as Soroban contracts.
// Testnet addresses below come from the Stellar Developer Docs, "Oracle providers":
// https://developers.stellar.org/docs/data/oracles/oracle-providers
// They were also checked against Soroban Testnet RPC (decimals/resolution/assets/lastprice).
// A Testnet reset can redeploy contracts; override with window.AYNQORA_CONFIG.reflectorContract.
export const SOROBAN_RPC_URL = 'https://soroban-testnet.stellar.org';
export const REFLECTOR_TESTNET_FEEDS = Object.freeze({
  externalCexDex: 'CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63',
  fiat: 'CCSSOHTBL3LEWUCBBEB5NJFC2OKFRC74OWEIJIZLRJBGAAU4VMU5NV4W',
  stellarDex: 'CAVLP5DH2GJPZMVO7IJY4CVOD5MWEFTJFVPD2YY2FQXOQHRGHK4D6HLP',
});
// Crypto feed (XLM, USDC, BTC...) quoted in USD. The fiat feed has no BOB (checked on Testnet).
export const REFLECTOR_CONTRACT = REFLECTOR_TESTNET_FEEDS.externalCexDex;

// MANUAL REFERENCE, NOT FROM AN ORACLE: Bolivia's official fixed rate (BOB per 1 USD).
// The market rate can differ. Review it before relying on it; override with
// window.AYNQORA_CONFIG.usdToBobRate.
export const USD_BOB_REFERENCE = '6.96';

// Dated manual reference: Banco Central de Chile, observed USD/CLP (2026-12-18).
// https://si3.bcentral.cl/indicadoressiete/secure/IndicadoresDiarios.aspx
// Demo reference only; not a live FX rate or a CLP settlement asset.
export const USD_CLP_REFERENCE = '1012.70';
export const USD_CLP_REFERENCE_DATE = '2026-12-18';

// Dated manual references for the Chinese yuan and the Korean won: central-bank reference rates observed through
// the Frankfurter API (https://frankfurter.dev, 2026-12-18). Demo references only; not live FX rates or settlement assets.
export const USD_CNY_REFERENCE = '6.7038';
export const USD_KRW_REFERENCE = '1345.05';
export const USD_CNY_REFERENCE_DATE = '2026-12-18';
export const USD_KRW_REFERENCE_DATE = '2026-12-18';

// Fiat currencies converted with a dated manual USD rate (BOB has its own, overridable one).
export const DATED_REFERENCES = Object.freeze({
  CLP: Object.freeze({ rate: USD_CLP_REFERENCE, date: USD_CLP_REFERENCE_DATE, source: 'chile' }),
  CNY: Object.freeze({ rate: USD_CNY_REFERENCE, date: USD_CNY_REFERENCE_DATE, source: 'central-banks' }),
  KRW: Object.freeze({ rate: USD_KRW_REFERENCE, date: USD_KRW_REFERENCE_DATE, source: 'central-banks' }),
});
// Currencies whose smallest unit is the whole peso/won: fractions are refused.
export const WHOLE_AMOUNT_FIAT = Object.freeze(['CLP', 'KRW']);

export const FIAT_INPUTS = Object.freeze(['USD', 'BOB', 'CLP', 'CNY', 'KRW']);
export const ORACLE_ASSETS = Object.freeze(['XLM', 'USDC']);
export const MAX_PRICE_AGE_SECONDS = 900; // Reflector resolution is 300 s; allow 3 missed rounds.
export const PRICE_CACHE_MS = 30000;
export const PRICE_TIMEOUT_MS = 8000;

const SDK_BROWSER_URL = 'https://esm.sh/@stellar/stellar-sdk@16.4.1?bundle';
const SIMULATION_SOURCE = 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF'; // never signed or submitted
const MAX_AMOUNT_UNITS = 10n ** 17n; // 10 integer digits + 7 decimals, same cap as cleanAmount

export const PRICING_MESSAGES = Object.freeze({
  unavailable: 'No se pudo consultar el oráculo de precios Reflector. Ingresa el monto directamente en el activo.',
  timeout: 'El oráculo de precios tardó demasiado en responder. Ingresa el monto directamente en el activo.',
  no_price: 'El oráculo no tiene un precio disponible para este activo.',
  stale: 'El precio del oráculo está desactualizado y no se usará para calcular el monto.',
  invalid: 'El oráculo devolvió un precio no válido.',
  amount: 'Ingresa un monto positivo con hasta siete decimales.',
  too_small: 'El monto es demasiado pequeño para expresarse en este activo.',
  too_large: 'El monto equivalente es demasiado grande.',
  unsupported: 'Esta moneda o activo no admite conversión.',
  rate: 'El tipo de cambio de referencia USD/BOB no es válido.',
  clp_amount: 'Ingresa un importe entero en CLP.',
  krw_amount: 'Ingresa un importe entero en KRW.',
});
export const ORACLE_FAILURE_CODES = Object.freeze(['unavailable', 'timeout', 'no_price', 'stale', 'invalid']);

export class PricingError extends Error {
  constructor(code, detail) {
    super(PRICING_MESSAGES[code] || PRICING_MESSAGES.unavailable);
    this.name = 'PricingError';
    this.code = code;
    if (detail) this.detail = String(detail);
  }
}

function withTimeout(promise, ms) {
  let timer;
  const timeout = new Promise((_, reject) => { timer = setTimeout(() => reject(new PricingError('timeout')), ms); });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

let sdkPromise;
function loadSdk() {
  sdkPromise ||= import(SDK_BROWSER_URL).catch(error => { sdkPromise = undefined; throw error; });
  return sdkPromise;
}

// "6.96" -> {num:696n, den:100n}; exact rational, no floats.
export function parseRate(value) {
  const match = /^(\d{1,6})(?:\.(\d{1,6}))?$/.exec(String(value ?? '').trim());
  if (!match) throw new PricingError('rate');
  const fraction = match[2] || '';
  const num = BigInt(match[1] + fraction);
  if (num <= 0n) throw new PricingError('rate');
  return { num, den: 10n ** BigInt(fraction.length) };
}

// 7-decimal asset units -> canonical string ("8.4237123"), trailing zeros trimmed.
export function unitsToAmount(units) {
  const whole = units / 10000000n;
  const fraction = String(units % 10000000n).padStart(7, '0').replace(/0+$/, '');
  return `${whole}${fraction ? '.' + fraction : ''}`;
}

// Scaled integer -> decimal string with `places` decimals (display only, rounds half up).
export function formatScaled(value, decimals, places = 4) {
  const scale = 10n ** BigInt(decimals);
  const factor = 10n ** BigInt(places);
  const scaled = (value * factor * 2n + scale) / (scale * 2n);
  const fraction = String(scaled % factor).padStart(places, '0');
  return places ? `${scaled / factor}.${fraction}` : String(scaled);
}

function toBigInt(value) {
  try {
    if (typeof value === 'bigint') return value;
    if (typeof value === 'number' && Number.isSafeInteger(value)) return BigInt(value);
    if (typeof value === 'string' && /^\d+$/.test(value)) return BigInt(value);
  } catch { /* fall through */ }
  return null;
}

function assertWholeAmount(currency, amountUnits) {
  if (WHOLE_AMOUNT_FIAT.includes(currency) && amountUnits % 10000000n !== 0n) {
    throw new PricingError(`${currency.toLowerCase()}_amount`);
  }
}

/**
 * Pure conversion: fiat/USD amount (7-decimal units) -> asset units (7 decimals).
 * asset = usd / priceUsd; BOB, CLP, CNY and KRW are first divided by their manual USD rates.
 * Rounds half up; all BigInt.
 */
export function convertToAssetUnits({ amountUnits, currency, price, localPerUsd }) {
  if (typeof amountUnits !== 'bigint' || amountUnits <= 0n) throw new PricingError('amount');
  if (!(price?.price > 0n) || !Number.isInteger(price.decimals)) throw new PricingError('invalid');
  let numerator = amountUnits * 10n ** BigInt(price.decimals);
  let denominator = price.price;
  assertWholeAmount(currency, amountUnits);
  const dated = DATED_REFERENCES[currency];
  if (currency === 'BOB' || dated) {
    const rate = dated ? parseRate(dated.rate) : localPerUsd || parseRate(USD_BOB_REFERENCE);
    numerator *= rate.den;
    denominator *= rate.num;
  } else if (currency !== 'USD') {
    throw new PricingError('unsupported');
  }
  const units = (2n * numerator + denominator) / (2n * denominator);
  if (units <= 0n) throw new PricingError('too_small');
  if (units >= MAX_AMOUNT_UNITS) throw new PricingError('too_large');
  return units;
}

export function createPricing(options = {}) {
  const contract = String(options.contract || REFLECTOR_CONTRACT).trim();
  const rpcUrl = options.rpcUrl || SOROBAN_RPC_URL;
  const timeoutMs = options.timeoutMs ?? PRICE_TIMEOUT_MS;
  const cacheMs = options.cacheMs ?? PRICE_CACHE_MS;
  const maxAge = options.maxAgeSeconds ?? MAX_PRICE_AGE_SECONDS;
  const now = options.now || (() => Date.now());
  const localPerUsd = () => parseRate(options.usdToBob || USD_BOB_REFERENCE);
  const cache = new Map();
  let decimalsCache = null;

  async function simulate(sdk, server, method, args = []) {
    const source = new sdk.Account(SIMULATION_SOURCE, '0');
    const tx = new sdk.TransactionBuilder(source, { fee: '100', networkPassphrase: PASS_PHRASE })
      .addOperation(new sdk.Contract(contract).call(method, ...args))
      .setTimeout(30)
      .build();
    const result = await server.simulateTransaction(tx);
    if (sdk.rpc.Api.isSimulationError(result)) throw new PricingError('unavailable', result.error);
    if (!result.result?.retval) throw new PricingError('unavailable', 'empty result');
    return sdk.scValToNative(result.result.retval);
  }

  async function readOracle(symbol) {
    const sdk = options.sdk || await loadSdk();
    const server = options.server || new sdk.rpc.Server(rpcUrl);
    const asset = sdk.xdr.ScVal.scvVec([sdk.xdr.ScVal.scvSymbol('Other'), sdk.xdr.ScVal.scvSymbol(symbol)]);
    const [decimalsRaw, last] = await Promise.all([
      decimalsCache === null ? simulate(sdk, server, 'decimals') : decimalsCache,
      simulate(sdk, server, 'lastprice', [asset]),
    ]);
    const decimals = Number(decimalsRaw);
    if (!Number.isInteger(decimals) || decimals < 0 || decimals > 30) throw new PricingError('invalid');
    decimalsCache = decimals;
    if (last === null || last === undefined) throw new PricingError('no_price');
    const price = toBigInt(last.price);
    const rawTimestamp = toBigInt(last.timestamp);
    if (price === null || price <= 0n || rawTimestamp === null) throw new PricingError('invalid');
    // Reflector timestamps are seconds; tolerate milliseconds defensively.
    const timestamp = Number(rawTimestamp > 100000000000n ? rawTimestamp / 1000n : rawTimestamp);
    return { symbol, price, decimals, timestamp, contract };
  }

  function checkFresh(entry) {
    const age = Math.floor(now() / 1000) - entry.timestamp;
    if (age > maxAge) throw new PricingError('stale');
    return { ...entry, ageSeconds: Math.max(0, age) };
  }

  /** USD price of one unit of `asset` as {price: bigint, decimals, timestamp, ageSeconds}. */
  async function getUsdPrice(asset = 'XLM') {
    const symbol = String(asset || '').toUpperCase();
    if (!ORACLE_ASSETS.includes(symbol)) throw new PricingError('unsupported');
    if (!/^C[A-Z2-7]{55}$/.test(contract)) throw new PricingError('unavailable', 'invalid contract id');
    const hit = cache.get(symbol);
    if (hit && now() - hit.at < cacheMs) return checkFresh(await hit.promise);
    const promise = withTimeout(readOracle(symbol), timeoutMs).catch(error => {
      cache.delete(symbol);
      throw error instanceof PricingError ? error : new PricingError('unavailable', error?.message);
    });
    cache.set(symbol, { at: now(), promise });
    return checkFresh(await promise);
  }

  /** Convert a USD/BOB/CLP/CNY/KRW amount into asset units, returning an exact decimal string. */
  async function quote({ amount, currency, asset = 'XLM' }) {
    const clean = cleanAmount(amount);
    if (!clean) throw new PricingError('amount');
    const code = String(currency || '').toUpperCase();
    if (!FIAT_INPUTS.includes(code)) throw new PricingError('unsupported');
    const amountUnits = amountToUnits(clean);
    assertWholeAmount(code, amountUnits);
    const dated = DATED_REFERENCES[code];
    const rate = code === 'BOB' ? localPerUsd() : null;
    const price = await getUsdPrice(asset);
    const units = convertToAssetUnits({ amountUnits, currency: code, price, localPerUsd: rate });
    return {
      amount: unitsToAmount(units), units, asset: String(asset).toUpperCase(), currency: code,
      price, usdToBob: rate ? options.usdToBob || USD_BOB_REFERENCE : null,
      usdToClp: code === 'CLP' ? USD_CLP_REFERENCE : null,
      usdToClpDate: code === 'CLP' ? USD_CLP_REFERENCE_DATE : null,
      reference: dated ? { currency: code, ...dated } : null,
    };
  }

  return { getUsdPrice, quote, clearCache() { cache.clear(); decimalsCache = null; }, contract };
}

const defaultPricing = createPricing();
export const getUsdPrice = asset => defaultPricing.getUsdPrice(asset);
