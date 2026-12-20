import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createPricing, convertToAssetUnits, parseRate, unitsToAmount, formatScaled,
  PricingError, REFLECTOR_CONTRACT, REFLECTOR_TESTNET_FEEDS, USD_BOB_REFERENCE, ORACLE_FAILURE_CODES,
  USD_CNY_REFERENCE, USD_KRW_REFERENCE, FIAT_INPUTS,
} from '../src/pricing.js';

const NOW_MS = 1_800_000_000_000;
const NOW_S = NOW_MS / 1000;
const D14 = 14;
const price14 = decimal => BigInt(Math.round(decimal * 1e6)) * 10n ** 8n; // e.g. 0.1187 -> 11870000...

// Minimal @stellar/stellar-sdk double: records calls, returns scripted retvals.
function mockSdk({ decimals = D14, last, simulationError, throwOnSimulate, delayMs = 0 } = {}) {
  const calls = [];
  const sdk = {
    Account: class { constructor(id, seq) { this.id = id; this.seq = seq; } },
    Contract: class { constructor(id) { this.id = id; } call(method, ...args) { return { contract: this.id, method, args }; } },
    TransactionBuilder: class {
      constructor(source, opts) { this.source = source; this.opts = opts; this.ops = []; }
      addOperation(op) { this.ops.push(op); return this; }
      setTimeout() { return this; }
      build() { return { op: this.ops[0], opts: this.opts }; }
    },
    xdr: { ScVal: { scvVec: items => ({ vec: items }), scvSymbol: s => ({ sym: s }) } },
    scValToNative: value => (value && value.isVoid ? null : value),
    rpc: { Api: { isSimulationError: r => Boolean(r.error) } },
  };
  const server = {
    async simulateTransaction(tx) {
      calls.push(tx);
      if (throwOnSimulate) throw throwOnSimulate;
      if (delayMs) await new Promise(r => setTimeout(r, delayMs));
      if (simulationError) return { error: simulationError };
      const raw = tx.op.method === 'decimals' ? decimals : last;
      const retval = raw === null ? { isVoid: true } : raw; // Option::None arrives as an scvVoid object
      return { result: { retval } };
    },
  };
  return { sdk, server, calls };
}

const fresh = (priceUnits, ageS = 60) => ({ price: priceUnits, timestamp: BigInt(NOW_S - ageS) });
const make = (script, extra = {}) => {
  const m = mockSdk(script);
  return { ...m, pricing: createPricing({ sdk: m.sdk, server: m.server, now: () => NOW_MS, ...extra }) };
};

test('configured Reflector testnet contracts match the Stellar docs list', () => {
  assert.equal(REFLECTOR_CONTRACT, 'CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63');
  assert.equal(REFLECTOR_TESTNET_FEEDS.fiat, 'CCSSOHTBL3LEWUCBBEB5NJFC2OKFRC74OWEIJIZLRJBGAAU4VMU5NV4W');
  assert.match(REFLECTOR_CONTRACT, /^C[A-Z2-7]{55}$/);
});

test('getUsdPrice calls lastprice(Other(symbol)) and decimals() with BigInt results', async () => {
  const { pricing, calls } = make({ last: fresh(11870851950753n) });
  const p = await pricing.getUsdPrice('xlm');
  assert.equal(p.price, 11870851950753n);
  assert.equal(p.decimals, 14);
  assert.equal(p.ageSeconds, 60);
  const methods = calls.map(c => c.op.method).sort();
  assert.deepEqual(methods, ['decimals', 'lastprice']);
  const lp = calls.find(c => c.op.method === 'lastprice').op;
  assert.equal(lp.contract, REFLECTOR_CONTRACT);
  assert.deepEqual(lp.args[0], { vec: [{ sym: 'Other' }, { sym: 'XLM' }] });
  assert.equal(calls[0].opts.networkPassphrase, 'Test SDF Network ; September 2015');
});

test('USD to XLM conversion is exact in 7-decimal units and rounds half up', () => {
  // 1 XLM = 0.5 USD (decimals 2 => price 50). 10 USD -> 20 XLM exactly.
  const p = { price: 50n, decimals: 2 };
  assert.equal(unitsToAmount(convertToAssetUnits({ amountUnits: 100000000n, currency: 'USD', price: p })), '20');
  // 1 USD at 1 XLM = 3 USD -> 0.3333333 (rounds down), 2 USD -> 0.6666667 (rounds up).
  const three = { price: 300n, decimals: 2 };
  assert.equal(unitsToAmount(convertToAssetUnits({ amountUnits: 10000000n, currency: 'USD', price: three })), '0.3333333');
  assert.equal(unitsToAmount(convertToAssetUnits({ amountUnits: 20000000n, currency: 'USD', price: three })), '0.6666667');
  // exact half rounds up: 1 unit / 2 -> 0.5 unit => 1 unit
  assert.equal(convertToAssetUnits({ amountUnits: 1n, currency: 'USD', price: { price: 2n, decimals: 0 } }), 1n);
});

test('no floating-point drift: large amounts and 14-decimal prices stay exact', () => {
  const p = { price: 11870851950753n, decimals: 14 }; // 0.11870851950753 USD
  const units = convertToAssetUnits({ amountUnits: 123456789012345n, currency: 'USD', price: p }); // 12,345,678.9012345 USD
  const expected = (2n * 123456789012345n * 10n ** 14n + 11870851950753n) / (2n * 11870851950753n);
  assert.equal(units, expected);
});

test('BOB uses the manual USD/BOB reference rate exactly', () => {
  assert.equal(USD_BOB_REFERENCE, '6.96');
  assert.deepEqual(parseRate('6.96'), { num: 696n, den: 100n });
  const p = { price: 100n, decimals: 2 }; // 1 XLM = 1 USD
  // 696 BOB = 100 USD = 100 XLM
  assert.equal(unitsToAmount(convertToAssetUnits({ amountUnits: 6960000000n, currency: 'BOB', price: p })), '100');
  assert.throws(() => parseRate('abc'), e => e.code === 'rate');
  assert.throws(() => parseRate('0'), e => e.code === 'rate');
});

test('CLP quotes use a dated manual reference and reject fractional pesos before oracle calls', async () => {
  const { pricing, calls } = make({ last: fresh(10n ** 14n) });
  await assert.rejects(pricing.quote({ amount: '1.5', currency: 'CLP' }), e => e.code === 'clp_amount');
  assert.equal(calls.length, 0);
  for (const asset of ['XLM', 'USDC']) {
    const q = await pricing.quote({ amount: '101270', currency: 'CLP', asset });
    assert.equal(q.amount, '100');
    assert.equal(q.asset, asset);
    assert.equal(q.usdToBob, null);
    assert.equal(q.usdToClp, '1012.70');
    assert.equal(q.usdToClpDate, '2026-12-18');
  }
});

test('CNY and KRW quote with dated manual references; KRW refuses fractional won', async () => {
  const { pricing, calls } = make({ last: fresh(10n ** 14n) }); // 1 XLM = 1 USD
  await assert.rejects(pricing.quote({ amount: '1.5', currency: 'KRW' }), e => e.code === 'krw_amount');
  assert.equal(calls.length, 0);
  assert.equal(USD_CNY_REFERENCE, '6.7038');
  assert.equal(USD_KRW_REFERENCE, '1345.05');
  const cny = await pricing.quote({ amount: '67.038', currency: 'CNY' });
  assert.equal(cny.amount, '10');
  assert.equal(cny.reference.rate, '6.7038');
  assert.equal(cny.reference.date, '2026-12-18');
  assert.equal(cny.usdToClp, null);
  const cnyCents = await pricing.quote({ amount: '6.70', currency: 'CNY' });
  assert.equal(cnyCents.amount, '0.9994332');
  const krw = await pricing.quote({ amount: '134505', currency: 'KRW', asset: 'USDC' });
  assert.equal(krw.amount, '100');
  assert.equal(krw.asset, 'USDC');
  assert.equal(krw.reference.currency, 'KRW');
  assert.equal(krw.usdToBob, null);
  assert.equal((await pricing.quote({ amount: '5', currency: 'USD' })).reference, null);
  assert.deepEqual([...FIAT_INPUTS], ['USD', 'BOB', 'CLP', 'CNY', 'KRW']);
});

test('quote returns exact string, rate used, and caps invalid input', async () => {
  const { pricing } = make({ last: fresh(10n ** 13n) }); // 0.1 USD per XLM
  const q = await pricing.quote({ amount: '25.5', currency: 'USD', asset: 'XLM' });
  assert.equal(q.amount, '255');
  assert.equal(q.units, 2550000000n);
  const bob = await pricing.quote({ amount: '696', currency: 'BOB', asset: 'XLM' });
  assert.equal(bob.amount, '1000');
  assert.equal(bob.usdToBob, '6.96');
  const custom = make({ last: fresh(10n ** 13n) }, { usdToBob: '7' });
  assert.equal((await custom.pricing.quote({ amount: '7', currency: 'BOB' })).amount, '10');
  await assert.rejects(pricing.quote({ amount: '0', currency: 'USD' }), e => e.code === 'amount');
  await assert.rejects(pricing.quote({ amount: '1.12345678', currency: 'USD' }), e => e.code === 'amount');
  await assert.rejects(pricing.quote({ amount: '5', currency: 'EUR' }), e => e.code === 'unsupported');
  await assert.rejects(pricing.getUsdPrice('BTC'), e => e.code === 'unsupported');
});

test('amount too small or too large for the asset is rejected', async () => {
  assert.throws(() => convertToAssetUnits({ amountUnits: 1n, currency: 'USD', price: { price: 10n ** 20n, decimals: 14 } }), e => e.code === 'too_small');
  assert.throws(() => convertToAssetUnits({ amountUnits: 9999999999n * 10n ** 7n, currency: 'USD', price: { price: 1n, decimals: 14 } }), e => e.code === 'too_large');
});

test('oracle failures degrade to clear PricingError codes', async () => {
  const sim = make({ simulationError: 'HostError: contract trapped' });
  await assert.rejects(sim.pricing.getUsdPrice('XLM'), e => e instanceof PricingError && e.code === 'unavailable' && /Reflector/.test(e.message));
  const net = make({ throwOnSimulate: new TypeError('Failed to fetch') });
  await assert.rejects(net.pricing.getUsdPrice('XLM'), e => e.code === 'unavailable');
  const none = make({ last: null });
  await assert.rejects(none.pricing.getUsdPrice('XLM'), e => e.code === 'no_price');
  const bad = make({ last: { price: -5n, timestamp: BigInt(NOW_S) } });
  await assert.rejects(bad.pricing.getUsdPrice('XLM'), e => e.code === 'invalid');
  const badDecimals = make({ decimals: 'x', last: fresh(10n) });
  await assert.rejects(badDecimals.pricing.getUsdPrice('XLM'), e => e.code === 'invalid');
  const badContract = createPricing({ contract: 'nope', sdk: mockSdk().sdk, server: mockSdk().server });
  await assert.rejects(badContract.getUsdPrice('XLM'), e => e.code === 'unavailable');
  assert.ok(['unavailable', 'timeout', 'no_price', 'stale', 'invalid'].every(c => ORACLE_FAILURE_CODES.includes(c)));
});

test('stale prices are refused (older than 15 minutes)', async () => {
  const old = make({ last: fresh(10n ** 13n, 901) });
  await assert.rejects(old.pricing.quote({ amount: '1', currency: 'USD' }), e => e.code === 'stale');
  const ok = make({ last: fresh(10n ** 13n, 899) });
  assert.equal((await ok.pricing.quote({ amount: '1', currency: 'USD' })).amount, '10');
});

test('millisecond timestamps are normalized', async () => {
  const { pricing } = make({ last: { price: 10n ** 13n, timestamp: BigInt(NOW_MS - 30000) } });
  const p = await pricing.getUsdPrice('XLM');
  assert.equal(p.ageSeconds, 30);
});

test('short in-memory cache avoids repeat RPC calls and expires', async () => {
  let clock = NOW_MS;
  const m = mockSdk({ last: { price: 10n ** 13n, timestamp: BigInt(NOW_S + 3600) } });
  const pricing = createPricing({ sdk: m.sdk, server: m.server, now: () => clock });
  await pricing.getUsdPrice('XLM');
  const first = m.calls.length;
  await pricing.getUsdPrice('XLM');
  assert.equal(m.calls.length, first);
  clock += 31000;
  await pricing.getUsdPrice('XLM');
  assert.ok(m.calls.length > first);
});

test('a failed lookup is not cached', async () => {
  const m = mockSdk({ throwOnSimulate: new Error('down') });
  const pricing = createPricing({ sdk: m.sdk, server: m.server, now: () => NOW_MS });
  await assert.rejects(pricing.getUsdPrice('XLM'));
  const n = m.calls.length;
  await assert.rejects(pricing.getUsdPrice('XLM'));
  assert.ok(m.calls.length > n);
});

test('slow RPC times out with a clear error', async () => {
  const m = mockSdk({ last: fresh(10n), delayMs: 200 });
  const pricing = createPricing({ sdk: m.sdk, server: m.server, now: () => NOW_MS, timeoutMs: 20 });
  await assert.rejects(pricing.getUsdPrice('XLM'), e => e.code === 'timeout');
});

test('formatting helpers', () => {
  assert.equal(unitsToAmount(84237123n), '8.4237123');
  assert.equal(unitsToAmount(10000000n), '1');
  assert.equal(unitsToAmount(1n), '0.0000001');
  assert.equal(formatScaled(11870851950753n, 14, 4), '0.1187');
  assert.equal(formatScaled(100042126217201n, 14, 4), '1.0004');
});

test('every oracle message and pricing UI phrase is translated in en, pt and fr', async () => {
  const { PRICING_MESSAGES } = await import('../src/pricing.js');
  const { i18n } = await import('../src/locale.js');
  const phrases = [
    ...Object.values(PRICING_MESSAGES),
    'Ingresar el monto en', 'Mismo activo de la solicitud', 'Equivale a', 'Precio del oráculo Reflector:',
    'Referencia manual, no proviene del oráculo:', 'Referencia fija del Banco Central de Chile:', 'Consultando precio en Reflector...',
    'Ingresa un monto para ver el equivalente.', 'La solicitud se guardará por este monto en el activo.',
  ];
  for (const phrase of phrases) {
    for (const lang of ['en', 'pt', 'fr']) assert.notEqual(i18n(phrase, lang), phrase, `${lang}: ${phrase}`);
  }
});

test('CSP allows the Soroban testnet RPC for browser simulation', async () => {
  const { readFile } = await import('node:fs/promises');
  const vercel = JSON.parse(await readFile(new URL('../vercel.json', import.meta.url), 'utf8'));
  const csp = vercel.headers[0].headers.find(h => h.key === 'Content-Security-Policy').value;
  const connect = csp.split(';').find(d => d.trim().startsWith('connect-src'));
  assert.match(connect, /https:\/\/soroban-testnet\.stellar\.org/);
});
