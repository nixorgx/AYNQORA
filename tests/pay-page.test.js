import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
import { resolvePage } from '../src/routes.js';
import {
  createPublicClient, normalizePublicRequest, loadPublicRequest, effectiveStatus, renderPayView,
  payLinkFor, payUri, findPaymentByRequest, createPayWatcher, drawPayQr,
} from '../src/pay.js';
import { TRANSLATION_ENTRIES, i18n } from '../src/locale.js';
import { PASS_PHRASE } from '../src/utils.js';

const PUB = 'G' + 'A'.repeat(55);
const ID = '3f2b8c1e-5d4a-4e7b-9a10-0c6d2e8f1a77';
const MEMO = 'AQ3F2B8C1E5D4A4E7B';
const HASH = 'a'.repeat(64);
const FUTURE = '2099-01-01T00:00:00.000Z';
const PAST = '2020-01-01T00:00:00.000Z';
const CONFIG = { supabaseUrl: 'https://example-project.supabase.co', supabasePublishableKey: 'sb_publishable_abcdefghijklmnopqrstuvwxyz' };
const wait = (ms = 30) => new Promise(resolve => setTimeout(resolve, ms));

const rpcRow = (over = {}) => ({
  business_name: 'Café Andino', amount: '25.5000000', asset_code: 'XLM', asset_issuer: '', memo: MEMO,
  concept: 'Pedido 42', status: 'pending', expires_at: FUTURE, wallet_address: PUB, network: 'testnet',
  wallet_verified: true, ...over,
});

// ---------------------------------------------------------------- routes

test('resolvePage maps #/pay/<uuid> to the public pay page without requiring a session', () => {
  assert.deepEqual(resolvePage(`#/pay/${ID}`, false, 'anonymous'), { page: 'pay', requested: null, payId: ID });
  assert.deepEqual(resolvePage(`#/pay/${ID}`, false, 'checking'), { page: 'pay', requested: null, payId: ID });
  assert.equal(resolvePage(`#/pay/${ID}`, true, 'authenticated').page, 'pay');
});

test('resolvePage normalizes the uuid (case, trailing slash, query) and is not a guest route', () => {
  assert.equal(resolvePage(`#/pay/${ID.toUpperCase()}`).payId, ID);
  assert.equal(resolvePage(`#/pay/${ID}/`).payId, ID);
  assert.equal(resolvePage(`#/pay/${ID}?utm=wa`).payId, ID);
  assert.equal(resolvePage(`#/pay/${ID}`).guest, undefined);
});

test('resolvePage still resolves the pay page, flagged invalid, for malformed ids', () => {
  for (const bad of ['', 'abc', '123', `${ID}x`, `${ID}/extra`, ID.slice(1), '../app/wallet', 'g'.repeat(36), `${ID.slice(0, 35)}%`]) {
    const resolved = resolvePage(`#/pay/${bad}`);
    assert.equal(resolved.page, 'pay', bad);
    assert.equal(resolved.payId, null, bad);
  }
  assert.equal(resolvePage('#/pay').page, 'landing');
});

test('existing routes are unchanged by the pay route', () => {
  assert.equal(resolvePage('#/app/requests', false, 'anonymous').page, 'login');
  assert.equal(resolvePage('#/explore/wallet').guest, true);
  assert.equal(resolvePage('#/').page, 'landing');
  assert.equal(resolvePage('#/payroll').page, 'landing');
});

// ---------------------------------------------------------------- data layer

test('normalizePublicRequest trims the exact decimal text and maps the public fields only', () => {
  const request = normalizePublicRequest(rpcRow());
  assert.deepEqual(request, {
    businessName: 'Café Andino', amount: '25.5', assetCode: 'XLM', assetIssuer: '', memo: MEMO, concept: 'Pedido 42',
    status: 'pending', expiresAt: FUTURE, address: PUB, network: 'testnet', walletVerified: true,
  });
  assert.equal(normalizePublicRequest(rpcRow({ amount: '0.0000001' })).amount, '0.0000001');
  assert.equal(normalizePublicRequest(rpcRow({ business_name: null })).businessName, '');
  assert.equal(normalizePublicRequest(rpcRow({ wallet_verified: null })).walletVerified, false);
});

test('normalizePublicRequest rejects rows that cannot be paid safely', () => {
  assert.equal(normalizePublicRequest(null), null);
  assert.equal(normalizePublicRequest(rpcRow({ wallet_address: 'nope' })), null);
  assert.equal(normalizePublicRequest(rpcRow({ network: 'public' })), null);
  assert.equal(normalizePublicRequest(rpcRow({ amount: '0' })), null);
  assert.equal(normalizePublicRequest(rpcRow({ asset_code: 'USDC', asset_issuer: '' })), null);
});

test('loadPublicRequest calls the RPC with the id and returns null when nothing matches', async () => {
  const calls = [];
  const client = { rpc: async (name, args) => { calls.push([name, args]); return { data: [rpcRow()], error: null }; } };
  const request = await loadPublicRequest(client, ID);
  assert.deepEqual(calls, [['ayn_public_request', { p_id: ID }]]);
  assert.equal(request.businessName, 'Café Andino');
  assert.equal(await loadPublicRequest({ rpc: async () => ({ data: [], error: null }) }, ID), null);
  assert.equal(await loadPublicRequest({ rpc: async () => ({ data: null, error: null }) }, ID), null);
  await assert.rejects(loadPublicRequest({ rpc: async () => ({ data: null, error: { message: 'boom' } }) }, ID), /boom/);
  await assert.rejects(loadPublicRequest(null, ID), /unconfigured/);
});

test('createPublicClient needs valid config and never persists or reuses a session', () => {
  assert.equal(createPublicClient({}, { createClient() { return {}; } }), null);
  assert.equal(createPublicClient(CONFIG, {}), null);
  const seen = [];
  const client = createPublicClient({ ...CONFIG, supabaseUrl: `${CONFIG.supabaseUrl}/` }, { createClient(...args) { seen.push(args); return { tag: 'anon' }; } });
  assert.equal(client.tag, 'anon');
  assert.equal(seen[0][0], CONFIG.supabaseUrl);
  assert.deepEqual(seen[0][2], { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } });
});

test('effectiveStatus: server paid/cancelled win, otherwise expiry decides', () => {
  const now = Date.parse('2026-06-01T00:00:00Z');
  assert.equal(effectiveStatus({ status: 'pending', expiresAt: FUTURE }, now), 'pending');
  assert.equal(effectiveStatus({ status: 'pending', expiresAt: PAST }, now), 'expired');
  assert.equal(effectiveStatus({ status: 'paid', expiresAt: PAST }, now), 'paid');
  assert.equal(effectiveStatus({ status: 'cancelled', expiresAt: FUTURE }, now), 'cancelled');
});

test('payLinkFor builds an origin+pathname hash link and payUri builds the SEP-7 uri', () => {
  assert.equal(payLinkFor(ID, { origin: 'https://aynqora.vercel.app', pathname: '/' }), `https://aynqora.vercel.app/#/pay/${ID}`);
  const uri = payUri(normalizePublicRequest(rpcRow()));
  assert.ok(uri.startsWith('web+stellar:pay?'));
  const params = new URL(uri).searchParams;
  assert.equal(params.get('destination'), PUB);
  assert.equal(params.get('amount'), '25.5');
  assert.equal(params.get('memo'), MEMO);
  assert.equal(params.get('network_passphrase'), PASS_PHRASE);
});

// ---------------------------------------------------------------- view

const view = (over = {}, row = {}) => renderPayView({ phase: 'ready', request: normalizePublicRequest(rpcRow(row)), now: Date.parse('2026-06-01T00:00:00Z'), ...over });

test('pending request shows merchant, amount, concept, expiry, QR slot, pay and copy buttons', () => {
  const html = view();
  assert.match(html, /Café Andino/);
  assert.match(html, /<strong>25[.,]50<\/strong> <span>XLM<\/span>/);
  assert.match(html, /Pedido 42/);
  assert.match(html, /Vence/);
  assert.match(html, /id="pay-qr"/);
  assert.match(html, /data-action="pay-wallet"/);
  assert.match(html, /data-action="copy" data-copy="web\+stellar:pay\?/);
  assert.match(html, /Pendiente de pago/);
  assert.match(html, /Esperando el pago/);
  assert.match(html, /Billetera verificada/);
  assert.doesNotMatch(html, /no ha sido verificada/);
});

test('unverified wallet shows a neutral warning instead of the badge', () => {
  const html = view({}, { wallet_verified: false });
  assert.doesNotMatch(html, /id="pay-verified"/);
  assert.match(html, /Billetera no verificada/);
  assert.match(html, /no ha sido verificada por AYNQORA/);
});

test('missing business name falls back to a neutral label', () => {
  assert.match(view({}, { business_name: null }), /Comercio no indicado/);
});

test('paid request is shown as paid with no payment controls or QR', () => {
  const html = view({}, { status: 'paid', expires_at: PAST });
  assert.match(html, /id="pay-status">Pagado</);
  assert.match(html, /ya fue pagada/);
  assert.doesNotMatch(html, /pay-wallet|id="pay-qr"|data-action="copy"/);
});

test('expired request says so clearly and offers no payment controls', () => {
  const html = view({}, { expires_at: PAST });
  assert.match(html, /id="pay-status">Vencida</);
  assert.match(html, /venció/);
  assert.doesNotMatch(html, /pay-wallet|id="pay-qr"|data-action="copy"/);
});

test('cancelled request warns the payer not to pay', () => {
  const html = view({}, { status: 'cancelled' });
  assert.match(html, /canceló esta solicitud/);
  assert.doesNotMatch(html, /pay-wallet/);
});

test('detected payment replaces the pay button with a pending-confirmation message and explorer link', () => {
  const html = view({ detected: { hash: HASH } });
  assert.match(html, /Pago detectado en Stellar/);
  assert.match(html, new RegExp(`stellar.expert/explorer/testnet/tx/${HASH}`));
  assert.doesNotMatch(html, /data-action="pay-wallet"/);
  assert.match(html, /id="pay-status">Pendiente de pago</, 'only the server may flip the status to paid');
});

test('watch errors, wallet errors and busy state are surfaced', () => {
  assert.match(view({ watchError: true }), /No se pudo consultar Stellar/);
  assert.match(view({ error: 'La firma fue rechazada.' }), /role="alert"[^>]*>[\s\S]*La firma fue rechazada\./);
  assert.match(view({ busy: true }), /pay-wallet" disabled/);
});

test('non-ready phases render clear states', () => {
  assert.match(renderPayView({ phase: 'invalid' }), /enlace de pago no es válido/);
  assert.match(renderPayView({ phase: 'notfound' }), /No encontramos esta solicitud/);
  assert.match(renderPayView({ phase: 'notfound', request: null }), /ninguna solicitud de pago/);
  assert.match(renderPayView({ phase: 'unconfigured' }), /Supabase no está configurado/);
  assert.match(renderPayView({ phase: 'loading' }), /Cargando solicitud/);
  const error = renderPayView({ phase: 'error' });
  assert.match(error, /No se pudo cargar la solicitud/);
  assert.match(error, /data-action="pay-reload"/);
});

test('merchant name and concept are HTML-escaped', () => {
  const html = view({}, { business_name: '<img src=x onerror=alert(1)>"\'&', concept: '<script>alert(2)</script>' });
  assert.doesNotMatch(html, /<img src=x/);
  assert.doesNotMatch(html, /<script>/);
  assert.match(html, /&lt;img src=x onerror=alert\(1\)&gt;&quot;&#39;&amp;/);
  assert.match(html, /&lt;script&gt;alert\(2\)&lt;\/script&gt;/);
});

test('drawPayQr uses the QR library when present and degrades with a clear message otherwise', () => {
  const request = normalizePublicRequest(rpcRow());
  const made = [];
  const el = { replaceChildren() {}, innerHTML: '' };
  class FakeQr { constructor(node, opts) { made.push([node, opts]); } }
  FakeQr.CorrectLevel = { M: 'M' };
  drawPayQr(el, request, { QRCode: FakeQr });
  assert.equal(made[0][0], el);
  assert.equal(made[0][1].text, payUri(request));
  const bare = { replaceChildren() {}, innerHTML: '' };
  drawPayQr(bare, request, {});
  assert.match(bare.innerHTML, /generador QR no está disponible/);
  drawPayQr(null, request, {});
});

// ---------------------------------------------------------------- live detection

const REQUEST = { address: PUB, memo: MEMO, amount: '25.5', assetCode: 'XLM', assetIssuer: '' };
const ISSUER = 'G' + 'B'.repeat(55);
const tx = (over = {}) => ({ successful: true, memo_type: 'text', memo: MEMO, hash: HASH, ...over });
const op = (over = {}) => ({ type: 'payment', to: PUB, amount: '25.5000000', asset_type: 'native', ...over });
// Horizon stub: /accounts/<pub>/transactions lists `records`; /transactions/<hash>/operations lists `ops` (per hash or for all).
const horizon = (records, ops = [op()]) => async url => {
  const hash = /\/transactions\/([a-f0-9]{64})\/operations/.exec(url)?.[1];
  const list = hash ? (Array.isArray(ops) ? ops : ops[hash] || []) : records;
  return { ok: true, status: 200, json: async () => ({ _embedded: { records: list } }) };
};

test('findPaymentByRequest matches only successful text-memo transactions with the exact memo', async () => {
  assert.deepEqual(await findPaymentByRequest(REQUEST, horizon([tx({ memo: 'OTHER' }), tx()])), { hash: HASH });
  assert.equal(await findPaymentByRequest(REQUEST, horizon([tx({ successful: false })])), null);
  assert.equal(await findPaymentByRequest(REQUEST, horizon([tx({ memo_type: 'id' })])), null);
  assert.equal(await findPaymentByRequest(REQUEST, horizon([])), null);
  assert.equal(await findPaymentByRequest(REQUEST, async () => ({ ok: false, status: 404 })), null);
  await assert.rejects(findPaymentByRequest(REQUEST, async () => ({ ok: false, status: 503 })), /horizon_503/);
});

test('a public 1-stroop transaction carrying the memo is NOT detected as the payment', async () => {
  const dust = [op({ amount: '0.0000001' })];
  assert.equal(await findPaymentByRequest(REQUEST, horizon([tx()], dust)), null);
});

test('detection also requires the destination, the exact amount and the asset of the request', async () => {
  const records = [tx()];
  assert.equal(await findPaymentByRequest(REQUEST, horizon(records, [op({ to: 'G' + 'C'.repeat(55) })])), null, 'other destination');
  assert.equal(await findPaymentByRequest(REQUEST, horizon(records, [op({ amount: '25.4999999' })])), null, 'other amount');
  assert.equal(await findPaymentByRequest(REQUEST, horizon(records, [op({ type: 'create_account' })])), null, 'not a payment');
  assert.equal(await findPaymentByRequest(REQUEST, horizon(records, [op({ asset_type: 'credit_alphanum4', asset_code: 'USDC', asset_issuer: ISSUER })])), null, 'other asset');
  const usdc = { ...REQUEST, assetCode: 'USDC', assetIssuer: ISSUER };
  assert.equal(await findPaymentByRequest(usdc, horizon(records, [op()])), null, 'XLM does not pay a USDC request');
  assert.deepEqual(
    await findPaymentByRequest(usdc, horizon(records, [op({ asset_type: 'credit_alphanum4', asset_code: 'USDC', asset_issuer: ISSUER })])),
    { hash: HASH },
  );
  assert.equal(await findPaymentByRequest(usdc, horizon(records, [op({ asset_type: 'credit_alphanum4', asset_code: 'USDC', asset_issuer: 'G' + 'D'.repeat(55) })])), null, 'forged issuer');
});

test('a dust transaction does not hide the real payment that also carries the memo', async () => {
  const dustHash = 'b'.repeat(64);
  const records = [tx({ hash: dustHash }), tx({ hash: HASH })];
  const found = await findPaymentByRequest(REQUEST, horizon(records, { [dustHash]: [op({ amount: '0.0000001' })], [HASH]: [op()] }));
  assert.deepEqual(found, { hash: HASH });
});

test('an operations lookup failure surfaces as an error instead of a false detection', async () => {
  const fetcher = async url => (url.includes('/operations')
    ? { ok: false, status: 500 }
    : { ok: true, status: 200, json: async () => ({ _embedded: { records: [tx()] } }) });
  await assert.rejects(findPaymentByRequest(REQUEST, fetcher), /horizon_500/);
});

function fakeTimers() {
  const fns = [];
  return {
    setTimer: fn => { fns.push(fn); return fns.length; },
    clearTimer: () => { fns.length = 0; },
    fire: () => fns.forEach(fn => fn()),
    get pending() { return fns.length; },
  };
}

test('watcher polls, stops on detection and reports it once', async () => {
  const timers = fakeTimers();
  const detected = [];
  const urls = [];
  let records = [];
  const fetcher = async url => { urls.push(url); return horizon(records)(url); };
  const watcher = createPayWatcher({
    ...REQUEST, expiresAt: FUTURE, onDetected: f => detected.push(f), fetcher,
    setTimer: timers.setTimer, clearTimer: timers.clearTimer, intervalMs: 5000,
  });
  await wait(5);
  assert.equal(detected.length, 0);
  assert.ok(watcher.active);
  assert.match(urls[0], new RegExp(`/accounts/${PUB}/transactions\\?order=desc&limit=15$`));
  records = [tx()];
  timers.fire();
  await wait(5);
  assert.deepEqual(detected, [{ hash: HASH }]);
  assert.equal(watcher.active, false);
  assert.equal(timers.pending, 0);
  const calls = urls.length;
  await watcher.tick();
  assert.equal(urls.length, calls, 'no more requests once stopped');
});

test('watcher stops at expiry without querying Horizon and reports it', async () => {
  const timers = fakeTimers();
  let expired = 0;
  let calls = 0;
  const watcher = createPayWatcher({
    ...REQUEST, expiresAt: PAST, onExpired: () => { expired += 1; }, fetcher: async url => { calls += 1; return horizon([])(url); },
    setTimer: timers.setTimer, clearTimer: timers.clearTimer,
  });
  await wait(5);
  assert.equal(expired, 1);
  assert.equal(calls, 0);
  assert.equal(watcher.active, false);
});

test('watcher reports network errors and recovers on the next tick', async () => {
  const timers = fakeTimers();
  const errors = [];
  let fail = true;
  const watcher = createPayWatcher({
    ...REQUEST, expiresAt: FUTURE, onError: err => errors.push(err),
    fetcher: async url => { if (fail) throw new TypeError('offline'); return horizon([])(url); },
    setTimer: timers.setTimer, clearTimer: timers.clearTimer,
  });
  await wait(5);
  assert.equal(errors.length, 1);
  assert.ok(errors[0] instanceof Error);
  fail = false;
  timers.fire();
  await wait(5);
  assert.equal(errors[1], null, 'null error clears the warning');
  assert.ok(watcher.active);
  watcher.stop();
});

// ---------------------------------------------------------------- i18n

test('every phrase used by the pay page exists in all four locales', () => {
  const phrases = [
    'El enlace de pago no es válido', 'Pagar con mi billetera', 'Billetera verificada', 'Billetera no verificada', 'Compartir enlace',
    'Esperando el pago. Buscamos tu transacción en Stellar cada 5 segundos.', 'Esta solicitud venció. Pide un enlace nuevo al comercio.',
    'Pago detectado en Stellar. El comercio lo confirmará en breve.', 'Compartir enlaces de pago requiere una cuenta.',
    'Solicitud de pago AYNQORA', 'Pagado', 'Pendiente de pago', 'No encontramos esta solicitud', 'Vence',
  ];
  const keys = new Set(TRANSLATION_ENTRIES.map(([es]) => es));
  for (const phrase of phrases) {
    assert.ok(keys.has(phrase), `missing: ${phrase}`);
    for (const locale of ['en', 'pt', 'fr']) assert.notEqual(i18n(phrase, locale), phrase, `${locale}: ${phrase}`);
  }
  // Cognates that are legitimately identical in Portuguese still need an entry and distinct en/fr text.
  for (const phrase of ['Vencida', 'Cancelada']) {
    assert.ok(keys.has(phrase), `missing: ${phrase}`);
    for (const locale of ['en', 'fr']) assert.notEqual(i18n(phrase, locale), phrase);
    assert.equal(i18n(phrase, 'pt'), phrase);
  }
  assert.equal(i18n('¿Pagar 25.5 XLM a Café? Confirmarás la firma en tu billetera Varial.', 'en'), 'Pay 25.5 XLM to Café? You will confirm the signature in your Varial wallet.');
  assert.equal(new Set(TRANSLATION_ENTRIES.map(([es]) => es)).size, TRANSLATION_ENTRIES.length, 'no duplicate keys');
});

// ---------------------------------------------------------------- app integration (mocked RPC, Horizon and wallet)

function createEnv({ hash, config = CONFIG, user = null, rows = {}, rpc = () => ({ data: [rpcRow()], error: null }), storage = null, location = {} }) {
  const app = { innerHTML: '' };
  const toast = { textContent: '', classList: { add() {}, remove() {} } };
  const listeners = {};
  const rpcCalls = [];
  const clients = [];
  const doc = {
    activeElement: { isConnected: false },
    body: { classList: { toggle() {} } },
    querySelector(selector) { return selector === '#app' ? app : selector === '#toast' ? toast : null; },
    addEventListener(type, handler) { listeners[type] = handler; },
  };
  const supabase = {
    createClient(url, key, options) {
      clients.push(options);
      return {
        auth: {
          async getUser() { return { data: { user }, error: null }; },
          onAuthStateChange() { return { data: { subscription: { unsubscribe() {} } } }; },
        },
        rpc(name, args) { rpcCalls.push({ name, args }); return Promise.resolve(rpc(args)); },
        from(table) {
          const builder = {
            select() { return builder; }, eq() { return builder; }, order() { return builder; }, limit() { return builder; },
            then(resolve, reject) { return Promise.resolve({ data: rows[table] || [], error: null }).then(resolve, reject); },
          };
          return builder;
        },
      };
    },
  };
  globalThis.document = doc;
  globalThis.location = { hash, origin: 'https://aynqora.test', pathname: '/app/', ...location };
  globalThis.window = { AYNQORA_CONFIG: config, supabase, location: globalThis.location, scrollTo() {}, addEventListener(type, cb) { listeners[type] = cb; } };
  globalThis.localStorage = { getItem() { return storage; }, setItem() {}, removeItem() {} };
  return { app, toast, listeners, rpcCalls, clients, navigate(next) { globalThis.location.hash = next; listeners.hashchange(); } };
}

function stubFetch(handler) {
  const original = globalThis.fetch;
  const urls = [];
  globalThis.fetch = async url => { urls.push(String(url)); return handler(String(url)); };
  return { urls, restore() { globalThis.fetch = original; } };
}
const notFound = async () => ({ ok: false, status: 404, json: async () => ({}) });
const clickAction = (env, dataset) => env.listeners.click({ target: { closest: selector => (selector === '[data-action]' ? { dataset } : null) } });

async function withPayPage(options, fn) {
  const stub = stubFetch(options.horizon || (async () => horizon([])()));
  const env = createEnv(options);
  try {
    await import(`../src/app.js?pay=${Date.now()}-${Math.random()}`);
    await wait(40);
    await fn(env, stub);
  } finally {
    env.navigate('#/');
    stub.restore();
  }
}

test('pay page loads through an anonymous client and RPC, renders the request and starts polling Horizon', async () => {
  await withPayPage({ hash: `#/pay/${ID}`, rpc: () => ({ data: [rpcRow({ business_name: 'Café <b>Andino</b>', concept: '<i>x</i>' })], error: null }) }, async (env, stub) => {
    assert.deepEqual(env.rpcCalls, [{ name: 'ayn_public_request', args: { p_id: ID } }]);
    assert.ok(env.clients.some(options => options?.auth?.persistSession === false), 'an anon client with no persisted session exists');
    assert.match(env.app.innerHTML, /Café &lt;b&gt;Andino&lt;\/b&gt;/);
    assert.doesNotMatch(env.app.innerHTML, /<b>Andino<\/b>|<i>x<\/i>/);
    assert.match(env.app.innerHTML, /&lt;i&gt;x&lt;\/i&gt;/);
    assert.match(env.app.innerHTML, /Pagar con mi billetera/);
    assert.match(env.app.innerHTML, /Billetera verificada/);
    assert.doesNotMatch(env.app.innerHTML, /name="password"/, 'no login wall');
    assert.ok(stub.urls.some(url => url.includes(`/accounts/${PUB}/transactions`)), 'polls Horizon for the destination');
  });
});

test('pay page shows paid, expired, cancelled, not-found, invalid, unconfigured and error states', async () => {
  const cases = [
    [{ rpc: () => ({ data: [rpcRow({ status: 'paid' })], error: null }) }, /ya fue pagada/],
    [{ rpc: () => ({ data: [rpcRow({ expires_at: PAST })], error: null }) }, /venció/],
    [{ rpc: () => ({ data: [rpcRow({ status: 'cancelled' })], error: null }) }, /canceló esta solicitud/],
    [{ rpc: () => ({ data: [], error: null }) }, /No encontramos esta solicitud/],
    [{ rpc: () => ({ data: null, error: { message: 'db down' } }) }, /No se pudo cargar la solicitud/],
    [{ config: {} }, /Supabase no está configurado/],
    [{ hash: '#/pay/not-a-uuid' }, /enlace de pago no es válido/],
  ];
  for (const [options, pattern] of cases) {
    await withPayPage({ hash: `#/pay/${ID}`, ...options }, async env => {
      assert.match(env.app.innerHTML, pattern);
      if (options.hash) assert.equal(env.rpcCalls.length, 0, 'invalid ids never reach the database');
      assert.doesNotMatch(env.app.innerHTML, /db down/, 'raw database errors are not shown');
    });
  }
});

test('a payment seen on Horizon is shown as detected but never as paid', async () => {
  await withPayPage({ hash: `#/pay/${ID}`, horizon: async url => horizon([tx()])(url) }, async env => {
    assert.match(env.app.innerHTML, /Pago detectado en Stellar/);
    assert.match(env.app.innerHTML, /id="pay-status">Pendiente de pago</);
    assert.ok(env.rpcCalls.length >= 2, 'status is re-read from the server after detection');
  });
});

test('a 1-stroop transaction with the public memo does not mark the page as detected', async () => {
  const dust = [op({ amount: '0.0000001' })];
  await withPayPage({ hash: `#/pay/${ID}`, horizon: async url => horizon([tx()], dust)(url) }, async env => {
    assert.doesNotMatch(env.app.innerHTML, /Pago detectado en Stellar/);
    assert.match(env.app.innerHTML, /id="pay-status">Pendiente de pago</);
  });
});

test('Horizon outages are reported without breaking the page', async () => {
  await withPayPage({ hash: `#/pay/${ID}`, horizon: async () => ({ ok: false, status: 503, json: async () => ({}) }) }, async env => {
    assert.match(env.app.innerHTML, /No se pudo consultar Stellar/);
    assert.match(env.app.innerHTML, /Pagar con mi billetera/);
  });
});

test('pay with wallet without an installed wallet reports the problem inside the page', async () => {
  await withPayPage({ hash: `#/pay/${ID}` }, async env => {
    await clickAction(env, { action: 'pay-wallet' });
    assert.match(env.app.innerHTML, /No se pudo cargar el selector de billeteras|Instala y desbloquea Varial/);
    assert.match(env.app.innerHTML, /data-action="pay-wallet"/, 'button is usable again');
  });
});

test('leaving the pay page stops polling', async () => {
  const stub = stubFetch(async () => horizon([])());
  const env = createEnv({ hash: `#/pay/${ID}` });
  try {
    await import(`../src/app.js?pay-leave=${Date.now()}`);
    await wait(40);
    env.navigate('#/');
    const seen = stub.urls.length;
    await wait(20);
    assert.equal(stub.urls.length, seen);
    assert.match(env.app.innerHTML, /Tus pagos,/);
  } finally {
    stub.restore();
  }
});

test('navigating from a valid pay link to an invalid one stops polling Horizon', async () => {
  mock.timers.enable({ apis: ['setInterval'] });
  const stub = stubFetch(async () => horizon([])());
  const env = createEnv({ hash: `#/pay/${ID}` });
  try {
    await import(`../src/app.js?pay-invalid=${Date.now()}`);
    await wait(40);
    const started = stub.urls.length;
    assert.ok(started > 0, 'polling started for the valid link');
    mock.timers.tick(5000);
    await wait(20);
    assert.ok(stub.urls.length > started, 'control: the interval keeps polling while the link is valid');
    env.navigate('#/pay/not-a-valid-id');
    assert.match(env.app.innerHTML, /El enlace de pago no es válido/);
    const seen = stub.urls.length;
    mock.timers.tick(20000);
    await wait(20);
    assert.equal(stub.urls.length, seen, 'no more Horizon requests');
  } finally {
    mock.timers.reset();
    env.navigate('#/');
    stub.restore();
  }
});

// ---------------------------------------------------------------- share button

const requestRow = { id: ID, wallet_address: PUB, amount_text: '25.5', asset_code: 'XLM', asset_issuer: '', concept: 'Pedido 42', memo: MEMO, created_at: '2026-06-01T00:00:00Z', expires_at: FUTURE, status: 'pending', transaction_hash: null, confirmed_at: null };
const userRows = { ayn_wallets: [{ public_key: PUB, verified_at: '2026-01-01T00:00:00Z' }], ayn_payment_requests: [requestRow], ayn_businesses: [{ business_name: 'Café Andino', description: '' }] };

async function withNavigator(value, fn) {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  Object.defineProperty(globalThis, 'navigator', { value, configurable: true, writable: true });
  try { await fn(); } finally {
    if (descriptor) Object.defineProperty(globalThis, 'navigator', descriptor); else delete globalThis.navigator;
  }
}

async function withPanel(fn) {
  const stub = stubFetch(notFound);
  const env = createEnv({ hash: '#/app/requests', user: { id: 'u1', email: 'a@example.com' }, rows: userRows });
  try {
    await import(`../src/app.js?share=${Date.now()}-${Math.random()}`);
    await wait(60);
    await fn(env);
  } finally {
    env.navigate('#/');
    stub.restore();
  }
}

test('the requests panel shows a share button and shares the #/pay link with navigator.share', async () => {
  await withPanel(async env => {
    assert.match(env.app.innerHTML, new RegExp(`data-action="share" data-id="${ID}"`));
    const shared = [];
    await withNavigator({ share: async data => { shared.push(data); } }, async () => {
      await clickAction(env, { action: 'share', id: ID });
    });
    assert.equal(shared.length, 1);
    assert.equal(shared[0].url, `https://aynqora.test/app/#/pay/${ID}`);
  });
});

test('share falls back to copying the link when navigator.share is missing or fails', async () => {
  await withPanel(async env => {
    const copied = [];
    const clipboard = { writeText: async text => { copied.push(text); } };
    await withNavigator({ clipboard }, async () => { await clickAction(env, { action: 'share', id: ID }); });
    await withNavigator({ clipboard, share: async () => { throw new Error('not allowed'); } }, async () => { await clickAction(env, { action: 'share', id: ID }); });
    assert.deepEqual(copied, [`https://aynqora.test/app/#/pay/${ID}`, `https://aynqora.test/app/#/pay/${ID}`]);
    assert.match(env.toast.textContent, /Copiado/);
  });
});

test('dismissing the share sheet does not copy anything and unknown ids are ignored', async () => {
  await withPanel(async env => {
    const copied = [];
    const abort = Object.assign(new Error('cancelled'), { name: 'AbortError' });
    await withNavigator({ clipboard: { writeText: async t => { copied.push(t); } }, share: async () => { throw abort; } }, async () => {
      await clickAction(env, { action: 'share', id: ID });
      await clickAction(env, { action: 'share', id: '00000000-0000-4000-8000-000000000000' });
    });
    assert.deepEqual(copied, []);
  });
});

test('explore mode has no share button (no RPC, no account)', async () => {
  const guest = JSON.stringify({ address: PUB, requests: [{ id: ID, address: PUB, amount: '5', assetCode: 'XLM', assetIssuer: '', concept: 'x', memo: MEMO, createdAt: '2026-06-01T00:00:00Z', expiresAt: FUTURE, status: 'pending', network: 'testnet' }], business: null });
  const stub = stubFetch(notFound);
  const env = createEnv({ hash: '#/explore/requests', storage: guest, config: {} });
  try {
    await import(`../src/app.js?explore-share=${Date.now()}`);
    await wait(60);
    assert.match(env.app.innerHTML, /data-action="details"/, 'the guest request is listed');
    assert.doesNotMatch(env.app.innerHTML, /data-action="share"/);
    await clickAction(env, { action: 'share', id: ID });
    assert.match(env.toast.textContent, /requiere una cuenta/);
    assert.equal(env.rpcCalls.length, 0);
  } finally {
    env.navigate('#/');
    stub.restore();
  }
});
