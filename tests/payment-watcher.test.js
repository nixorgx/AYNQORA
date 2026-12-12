import test from 'node:test';
import assert from 'node:assert/strict';
import { createPaymentWatcher, isRequestWatchable, paymentMatchesRequest } from '../src/payment-watcher.js';
import { describeExpiry } from '../src/utils.js';
import { i18n } from '../src/locale.js';

const ADDRESS = `G${'A'.repeat(55)}`;
const OTHER_ADDRESS = `G${'B'.repeat(55)}`;
const HASH = 'a'.repeat(64);
const HASH_2 = 'b'.repeat(64);
const NOW = Date.parse('2026-12-10T12:00:00Z');
const HORIZON = 'https://horizon.test';

class FakeEventSource {
  static instances = [];
  constructor(url) { this.url = url; this.closed = false; FakeEventSource.instances.push(this); }
  close() { this.closed = true; }
  emit(data) { this.onmessage?.({ data: typeof data === 'string' ? data : JSON.stringify(data) }); }
  fail() { this.onerror?.({}); }
  open() { this.onopen?.({}); }
}

function setup(options = {}) {
  FakeEventSource.instances = [];
  const clock = { t: NOW };
  const timers = [];
  const transactions = new Map();
  const fetchCalls = [];
  const verifyCalls = [];
  const confirmed = [];
  const errors = [];
  let expired = 0;
  const watcher = createPaymentWatcher({
    EventSource: FakeEventSource,
    horizonRoot: HORIZON,
    fetch: async (url) => {
      fetchCalls.push(url);
      const hash = url.split('/').pop();
      const tx = transactions.get(hash);
      return tx ? { ok: true, status: 200, json: async () => tx } : { ok: false, status: 404, json: async () => ({}) };
    },
    verify: async (id, hash) => { verifyCalls.push({ id, hash }); return options.verify ? options.verify(id, hash) : true; },
    onConfirmed: (info) => confirmed.push(info),
    onError: (error) => errors.push(error),
    onExpire: () => { expired += 1; },
    now: () => clock.t,
    schedule: (fn, ms) => { const timer = { fn, ms, cancelled: false }; timers.push(timer); return timer; },
    cancel: (timer) => { timer.cancelled = true; },
    retryDelays: options.retryDelays ?? [],
  });
  const pending = () => timers.filter((timer) => !timer.cancelled);
  const fire = (timer) => { timer.cancelled = true; timer.fn(); };
  return { watcher, clock, timers, pending, fire, transactions, fetchCalls, verifyCalls, confirmed, errors, expired: () => expired };
}

const settle = async () => { for (let i = 0; i < 8; i += 1) await new Promise((resolve) => setImmediate(resolve)); };
const makeRequest = (overrides = {}) => ({
  id: 'req-1', address: ADDRESS, amount: '25.5', assetCode: 'XLM', assetIssuer: '', memo: 'AYN-1',
  status: 'pending', createdAt: new Date(NOW - 3600000).toISOString(), expiresAt: new Date(NOW + 86400000).toISOString(),
  ...overrides,
});
const makePayment = (overrides = {}) => ({
  id: '1001', type: 'payment', to: ADDRESS, from: OTHER_ADDRESS, amount: '25.5000000', asset_type: 'native',
  transaction_hash: HASH, paging_token: '1001', created_at: new Date(NOW).toISOString(), ...overrides,
});
const makeTx = (overrides = {}) => ({ hash: HASH, successful: true, memo_type: 'text', memo: 'AYN-1', ...overrides });

test('opens one stream at cursor=now and matches a payment by amount, asset and memo', async () => {
  const ctx = setup();
  ctx.transactions.set(HASH, makeTx());
  ctx.watcher.sync([makeRequest()]);
  assert.equal(FakeEventSource.instances.length, 1);
  assert.equal(FakeEventSource.instances[0].url, `${HORIZON}/accounts/${ADDRESS}/payments?cursor=now`);
  FakeEventSource.instances[0].emit('"hello"');
  FakeEventSource.instances[0].emit(makePayment());
  await settle();
  assert.deepEqual(ctx.verifyCalls, [{ id: 'req-1', hash: HASH }]);
  assert.equal(ctx.fetchCalls[0], `${HORIZON}/transactions/${HASH}`);
  assert.equal(ctx.confirmed.length, 1);
  assert.equal(ctx.confirmed[0].request.id, 'req-1');
  assert.equal(ctx.confirmed[0].hash, HASH);
});

test('a payment whose memo differs is ignored and never verified', async () => {
  const ctx = setup();
  ctx.transactions.set(HASH, makeTx({ memo: 'AYN-OTHER' }));
  ctx.watcher.sync([makeRequest()]);
  FakeEventSource.instances[0].emit(makePayment());
  await settle();
  assert.equal(ctx.fetchCalls.length, 1);
  assert.deepEqual(ctx.verifyCalls, []);
  assert.deepEqual(ctx.confirmed, []);
});

test('picks the request whose memo matches when several share the same amount', async () => {
  const ctx = setup();
  ctx.transactions.set(HASH, makeTx({ memo: 'AYN-2' }));
  ctx.watcher.sync([makeRequest(), makeRequest({ id: 'req-2', memo: 'AYN-2' })]);
  FakeEventSource.instances[0].emit(makePayment());
  await settle();
  assert.deepEqual(ctx.verifyCalls, [{ id: 'req-2', hash: HASH }]);
});

test('ignores amount mismatches, failed transactions, non-text memos and spoofed XLM credit assets', async () => {
  const ctx = setup();
  ctx.transactions.set(HASH, makeTx());
  ctx.transactions.set(HASH_2, makeTx({ hash: HASH_2, successful: false }));
  ctx.watcher.sync([makeRequest()]);
  const [source] = FakeEventSource.instances;
  source.emit(makePayment({ id: '1', amount: '25.4999999' }));
  source.emit(makePayment({ id: '2', asset_type: 'credit_alphanum4', asset_code: 'XLM', asset_issuer: OTHER_ADDRESS }));
  source.emit(makePayment({ id: '3', to: OTHER_ADDRESS }));
  source.emit(makePayment({ id: '4', type: 'create_account' }));
  source.emit(makePayment({ id: '5', transaction_hash: 'not-a-hash' }));
  source.emit(makePayment({ id: '6', transaction_hash: HASH_2 }));
  source.emit('not json');
  await settle();
  assert.deepEqual(ctx.verifyCalls, []);
  assert.equal(ctx.fetchCalls.length, 1);
});

test('expired and non-pending requests are not watched', () => {
  const ctx = setup();
  ctx.watcher.sync([
    makeRequest({ expiresAt: new Date(NOW - 1000).toISOString() }),
    makeRequest({ id: 'req-2', status: 'paid' }),
    makeRequest({ id: 'req-3', expiresAt: 'garbage' }),
  ]);
  assert.equal(FakeEventSource.instances.length, 0);
  assert.deepEqual(ctx.watcher.activeAddresses(), []);
  assert.equal(isRequestWatchable(makeRequest(), NOW), true);
  assert.equal(isRequestWatchable(makeRequest({ expiresAt: new Date(NOW).toISOString() }), NOW), false);
});

test('a request that expires while the stream is open is ignored and its stream closes', async () => {
  const ctx = setup();
  ctx.transactions.set(HASH, makeTx());
  ctx.watcher.sync([makeRequest({ expiresAt: new Date(NOW + 60000).toISOString() })]);
  const [source] = FakeEventSource.instances;
  const expiryTimer = ctx.pending().at(-1);
  assert.equal(expiryTimer.ms, 60050);
  ctx.clock.t = NOW + 61000;
  source.emit(makePayment());
  await settle();
  assert.deepEqual(ctx.fetchCalls, []);
  assert.deepEqual(ctx.verifyCalls, []);
  ctx.fire(expiryTimer);
  assert.equal(source.closed, true);
  assert.deepEqual(ctx.watcher.activeAddresses(), []);
  assert.equal(ctx.expired(), 1);
});

test('deduplicates streams per address and verifications per event', async () => {
  const ctx = setup();
  ctx.transactions.set(HASH, makeTx());
  const requests = [makeRequest(), makeRequest({ id: 'req-2', memo: 'AYN-2' })];
  ctx.watcher.sync(requests);
  ctx.watcher.sync(requests);
  ctx.watcher.sync([...requests]);
  assert.equal(FakeEventSource.instances.length, 1);
  const [source] = FakeEventSource.instances;
  source.emit(makePayment());
  source.emit(makePayment());
  await settle();
  assert.equal(ctx.verifyCalls.length, 1);
  assert.equal(ctx.confirmed.length, 1);
});

test('does not start a second concurrent verification for a request already in flight', async () => {
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const ctx = setup({ verify: () => gate.then(() => true) });
  ctx.transactions.set(HASH, makeTx());
  ctx.transactions.set(HASH_2, makeTx({ hash: HASH_2 }));
  ctx.watcher.sync([makeRequest()]);
  const [source] = FakeEventSource.instances;
  source.emit(makePayment());
  await settle();
  source.emit(makePayment({ id: '1002', transaction_hash: HASH_2 }));
  await settle();
  assert.equal(ctx.verifyCalls.length, 1);
  release();
  await settle();
  assert.equal(ctx.confirmed.length, 1);
});

test('keeps a separate stream per wallet address and closes streams that are no longer needed', () => {
  const ctx = setup();
  ctx.watcher.sync([makeRequest(), makeRequest({ id: 'req-2', address: OTHER_ADDRESS })]);
  assert.deepEqual(ctx.watcher.activeAddresses().sort(), [ADDRESS, OTHER_ADDRESS].sort());
  ctx.watcher.sync([makeRequest({ id: 'req-2', address: OTHER_ADDRESS })]);
  assert.deepEqual(ctx.watcher.activeAddresses(), [OTHER_ADDRESS]);
  assert.equal(FakeEventSource.instances[0].closed, true);
  assert.equal(FakeEventSource.instances[1].closed, false);
});

test('stop closes every stream, cancels timers and aborts pending verification', async () => {
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const ctx = setup({ verify: () => gate.then(() => true) });
  ctx.transactions.set(HASH, makeTx());
  ctx.watcher.sync([makeRequest(), makeRequest({ id: 'req-2', address: OTHER_ADDRESS, memo: 'AYN-2' })]);
  FakeEventSource.instances[0].emit(makePayment());
  await settle();
  ctx.watcher.stop();
  assert.ok(FakeEventSource.instances.every((source) => source.closed));
  assert.deepEqual(ctx.watcher.activeAddresses(), []);
  assert.deepEqual(ctx.pending(), []);
  release();
  await settle();
  assert.deepEqual(ctx.confirmed, []);
  // A closed source can no longer drive anything.
  FakeEventSource.instances[0].emit(makePayment());
  await settle();
  assert.equal(ctx.verifyCalls.length, 1);
});

test('reconnects with exponential backoff, resumes from the last cursor and resets after opening', () => {
  const ctx = setup();
  ctx.watcher.sync([makeRequest()]);
  const first = FakeEventSource.instances[0];
  first.emit(makePayment({ id: '1', paging_token: '555-1', amount: '1' }));
  first.fail();
  assert.equal(first.closed, true);
  const retry1 = ctx.pending().find((timer) => timer.ms <= 30000);
  assert.equal(retry1.ms, 1000);
  ctx.fire(retry1);
  const second = FakeEventSource.instances[1];
  assert.equal(second.url, `${HORIZON}/accounts/${ADDRESS}/payments?cursor=555-1`);
  second.fail();
  const retry2 = ctx.pending().find((timer) => timer.ms === 2000);
  assert.ok(retry2);
  ctx.fire(retry2);
  const third = FakeEventSource.instances[2];
  third.fail();
  assert.ok(ctx.pending().some((timer) => timer.ms === 4000));
  ctx.fire(ctx.pending().find((timer) => timer.ms === 4000));
  const fourth = FakeEventSource.instances[3];
  fourth.open();
  fourth.fail();
  assert.ok(ctx.pending().some((timer) => timer.ms === 1000));
});

test('backoff is capped and a reconnect timer is cancelled when the stream is closed', () => {
  const ctx = setup();
  ctx.watcher.sync([makeRequest()]);
  const reconnectTimers = () => ctx.pending().filter((timer) => timer.ms <= 30000);
  for (let i = 0; i < 8; i += 1) {
    FakeEventSource.instances.at(-1).fail();
    ctx.fire(reconnectTimers()[0]);
  }
  FakeEventSource.instances.at(-1).fail();
  assert.equal(reconnectTimers().length, 1);
  assert.equal(reconnectTimers()[0].ms, 30000);
  const reconnect = reconnectTimers()[0];
  ctx.watcher.stop();
  assert.equal(reconnect.cancelled, true);
  const count = FakeEventSource.instances.length;
  reconnect.fn();
  assert.equal(FakeEventSource.instances.length, count);
});

test('retries a verification that could not complete yet and reports a final failure', async () => {
  let calls = 0;
  const ctx = setup({ retryDelays: [10, 20], verify: () => { calls += 1; return calls >= 2; } });
  ctx.transactions.set(HASH, makeTx());
  ctx.watcher.sync([makeRequest()]);
  FakeEventSource.instances[0].emit(makePayment());
  await settle();
  const retry = ctx.pending().find((timer) => timer.ms === 10);
  ctx.fire(retry);
  await settle();
  assert.equal(ctx.verifyCalls.length, 2);
  assert.equal(ctx.confirmed.length, 1);

  const failing = setup({ retryDelays: [5], verify: () => false });
  failing.transactions.set(HASH, makeTx());
  failing.watcher.sync([makeRequest()]);
  FakeEventSource.instances[0].emit(makePayment());
  await settle();
  failing.fire(failing.pending().find((timer) => timer.ms === 5));
  await settle();
  assert.equal(failing.confirmed.length, 0);
  assert.equal(failing.errors.length, 1);
});

test('does nothing when EventSource is unavailable', () => {
  const watcher = createPaymentWatcher({ EventSource: undefined, verify: async () => true });
  assert.equal(watcher.supported, false);
  watcher.sync([makeRequest()]);
  assert.deepEqual(watcher.activeAddresses(), []);
  watcher.stop();
});

test('paymentMatchesRequest compares units, not strings', () => {
  assert.equal(paymentMatchesRequest(makePayment({ amount: '25.5000000' }), makeRequest({ amount: '25.50' })), true);
  assert.equal(paymentMatchesRequest(makePayment({ amount: '25.5000001' }), makeRequest()), false);
  const issued = makeRequest({ assetCode: 'USDC', assetIssuer: OTHER_ADDRESS });
  assert.equal(paymentMatchesRequest(makePayment({ asset_type: 'credit_alphanum4', asset_code: 'USDC', asset_issuer: OTHER_ADDRESS }), issued), true);
  assert.equal(paymentMatchesRequest(makePayment(), issued), false);
});

test('describeExpiry reports remaining time or expiry and is translated', () => {
  assert.deepEqual(describeExpiry(new Date(NOW + 3.5 * 86400000).toISOString(), NOW), { expired: false, label: 'Vence en 3 d' });
  assert.equal(describeExpiry(new Date(NOW + 5 * 3600000).toISOString(), NOW).label, 'Vence en 5 h');
  assert.equal(describeExpiry(new Date(NOW + 12 * 60000).toISOString(), NOW).label, 'Vence en 12 min');
  assert.equal(describeExpiry(new Date(NOW + 20000).toISOString(), NOW).label, 'Vence en menos de 1 min');
  assert.deepEqual(describeExpiry(new Date(NOW - 1).toISOString(), NOW), { expired: true, label: 'Vencida' });
  assert.equal(describeExpiry('nope', NOW), null);
  assert.equal(i18n('Vence en 3 d', 'en'), 'Expires in 3 d');
  assert.equal(i18n('Vence en 5 h', 'fr'), 'Expire dans 5 h');
  assert.equal(i18n('Vence en 12 min', 'pt'), 'Vence em 12 min');
  assert.equal(i18n('Vencida', 'en'), 'Expired');
  assert.equal(i18n('Pago recibido', 'fr'), 'Paiement reçu');
});
