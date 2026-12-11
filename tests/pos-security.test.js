import test from 'node:test';
import assert from 'node:assert/strict';
import { createDataService, friendlyRequestError, REQUEST_RATE_LIMIT_MESSAGE, REQUEST_PENDING_LIMIT_MESSAGE, REQUEST_AMOUNT_LIMIT_MESSAGE } from '../src/data.js';
import { createGuestStore } from '../src/demo-store.js';
import { i18n, LOCALES } from '../src/locale.js';
import { formatAmount, localeTag, cleanAmount, exceedsMaxAmount, formatTime } from '../src/utils.js';
import { applyKey } from '../src/pos.js';
import { posWaiting } from '../src/pos-view.js';

const ADDRESS = `G${'A'.repeat(55)}`;
const ID = 'e23e4567-e89b-12d3-a456-426614174000';

function failingInsert(message) {
  const table = { insert() { return { select: () => ({ single: async () => ({ data: null, error: { message } }) }) }; } };
  return createDataService({ client: { from: () => table } });
}

// ---- M1: database limits surface as readable, translated messages ----
test('the request limits raised by the database become readable messages in every language', async () => {
  const rate = failingInsert('ayn_request_rate_limited: demasiadas solicitudes en poco tiempo');
  await assert.rejects(() => rate.createRequest('u', { id: ID, address: ADDRESS, amount: '1' }), { message: REQUEST_RATE_LIMIT_MESSAGE });
  const pending = failingInsert('ayn_request_pending_limit: demasiadas solicitudes pendientes');
  await assert.rejects(() => pending.createRequest('u', { id: ID, address: ADDRESS, amount: '1' }), { message: REQUEST_PENDING_LIMIT_MESSAGE });
  for (const message of [REQUEST_RATE_LIMIT_MESSAGE, REQUEST_PENDING_LIMIT_MESSAGE]) {
    for (const locale of LOCALES.filter(l => l !== 'es')) assert.notEqual(i18n(message, locale), message, `${locale}: ${message}`);
  }
  assert.equal(friendlyRequestError('otro error'), 'otro error');
});

// ---- L1: amounts are formatted from their text, not from a double ----
test('formatAmount keeps every digit of an amount given as text', () => {
  assert.equal(formatAmount('9999999999.9999999', 2, 7, 'en'), '9,999,999,999.9999999');
  assert.equal(formatAmount('9999999999.9999999', 2, 7, 'fr'), new Intl.NumberFormat('fr-FR').format(9999999999n) + ',9999999');
  assert.equal(formatAmount('9999999999.9999999', 2, 7, 'es').endsWith(',9999999'), true);
  assert.equal(formatAmount('9999999999', 2, 7, 'en'), '9,999,999,999.00');
  assert.equal(formatAmount('0.1', 2, 7, 'en'), '0.10');
  assert.equal(formatAmount('12.50', 2, 7, 'pt'), '12,50');
  assert.equal(formatAmount('1234.5', 2, 7, 'en'), '1,234.50');
  assert.equal(formatAmount('0.0000001', 2, 7, 'en'), '0.0000001');
});

test('formatAmount text path matches Intl for ordinary amounts and falls back to Number when it would have to round', () => {
  for (const lang of ['es', 'en', 'pt', 'fr']) {
    for (const amount of ['0', '1', '12.5', '1234.5678', '1000000', '0.05']) {
      const expected = new Intl.NumberFormat(localeTag(lang), { minimumFractionDigits: 2, maximumFractionDigits: 7 }).format(Number(amount));
      assert.equal(formatAmount(amount, 2, 7, lang), expected, `${lang} ${amount}`);
    }
  }
  assert.equal(formatAmount('1.23456789', 2, 4, 'en'), '1.2346'); // rounding needed -> same as before
  assert.equal(formatAmount('1.50000000', 2, 4, 'en'), '1.50'); // only zeros beyond max
  assert.equal(formatAmount('abc', 2, 7, 'en'), '—');
  assert.equal(formatAmount('-5', 2, 7, 'en'), '-5.00');
});

// ---- L2: the keypad and cleanAmount stop at the database maximum ----
test('the keypad never types past 9999999999 and cleanAmount rejects anything above it', () => {
  const type = keys => [...keys].reduce((value, key) => applyKey(value, key), '');
  assert.equal(type('9999999999.0000001'), '9999999999.000000');
  assert.equal(type('9999999999.0'), '9999999999.0');
  assert.equal(type('9999999999.00000001'), '9999999999.0000000');
  assert.equal(type('9999999998.9999999'), '9999999998.9999999');
  assert.equal(cleanAmount('9999999999'), '9999999999');
  assert.equal(cleanAmount('9999999999.0000000'), '9999999999.0000000');
  assert.equal(cleanAmount('9999999999.0000001'), null);
  assert.equal(cleanAmount('9999999998.9999999'), '9999999998.9999999');
  assert.equal(exceedsMaxAmount('9999999999.0000001'), true);
  assert.equal(exceedsMaxAmount('9999999999.0000000'), false);
  assert.equal(exceedsMaxAmount('12.5'), false);
});

test('the amount CHECK of the database becomes a translated message', async () => {
  const db = failingInsert('new row for relation "ayn_payment_requests" violates check constraint "ayn_payment_requests_amount_check"');
  await assert.rejects(() => db.createRequest('u', { id: ID, address: ADDRESS, amount: '1' }), { message: REQUEST_AMOUNT_LIMIT_MESSAGE });
  for (const locale of LOCALES.filter(l => l !== 'es')) assert.notEqual(i18n(REQUEST_AMOUNT_LIMIT_MESSAGE, locale), REQUEST_AMOUNT_LIMIT_MESSAGE, locale);
});

// ---- L3: the QR screen shows the fiat amount the charge came from ----
test('the waiting screen shows the original USD/BOB amount and quote time, translated in every language', () => {
  const base = { amountText: '24.50', assetCode: 'XLM', memo: 'AQ123', uri: 'web+stellar:pay?x=1', requestId: ID };
  assert.doesNotMatch(posWaiting(base), /pos-fs-equivalent/);
  const html = posWaiting({ ...base, equivalent: 'Equivale a 5 USD · cotización de 14:32' });
  assert.match(html, /<p class="pos-fs-equivalent">Equivale a 5 USD · cotización de 14:32<\/p>/);
  const spanish = 'Equivale a 5 USD · cotización de 14:32';
  assert.equal(i18n(spanish, 'en'), 'Equals 5 USD · quote from 14:32');
  assert.equal(i18n(spanish, 'pt'), 'Equivale a 5 USD · cotação das 14:32');
  assert.equal(i18n(spanish, 'fr'), 'Équivaut à 5 USD · cours de 14:32');
  assert.equal(i18n('Equivale a ≈ 24.5 XLM', 'en'), 'Equals ≈ 24.5 XLM');
});

test('formatTime renders hh:mm in the locale and tolerates bad input', () => {
  const when = new Date(2026, 11, 11, 14, 32).getTime();
  assert.match(formatTime(when, 'en'), /2:32|14:32/);
  assert.match(formatTime(when, 'fr'), /14:32/);
  assert.equal(formatTime(Number.NaN, 'en'), '—');
});

// ---- M2: short expiry and cancellation of pending requests ----
test('data service sends a short expiry and deletes only pending requests of the user', async () => {
  const inserted = [];
  const calls = [];
  const row = { id: ID, wallet_address: ADDRESS, amount: '7.0000000', asset_code: 'XLM', asset_issuer: '', memo: 'AQ1', concept: '', created_at: '2026-12-09', status: 'pending' };
  const table = {
    insert(x) { inserted.push(x); return { select: () => ({ single: async () => ({ data: row, error: null }) }) }; },
    delete() {
      const chain = { eq(column, value) { calls.push([column, value]); return chain; }, select: async () => ({ data: [{ id: ID }], error: null }) };
      return chain;
    },
  };
  const db = createDataService({ client: { from: () => table } });
  const soon = new Date(Date.now() + 30 * 60 * 1000).toISOString();
  await db.createRequest('u', { id: ID, address: ADDRESS, amount: '7', expiresAt: soon });
  assert.equal(inserted[0].expires_at, soon);
  await db.createRequest('u', { id: ID, address: ADDRESS, amount: '7' });
  assert.equal('expires_at' in inserted[1], false);
  await assert.rejects(() => db.createRequest('u', { id: ID, address: ADDRESS, amount: '7', expiresAt: '2020-01-01T00:00:00Z' }), /caducidad/);
  await assert.rejects(() => db.createRequest('u', { id: ID, address: ADDRESS, amount: '7', expiresAt: 'mañana' }), /caducidad/);
  assert.equal(inserted.length, 2);
  assert.equal(await db.deleteRequest('u', ID), true);
  assert.deepEqual(calls, [['id', ID], ['user_id', 'u'], ['status', 'pending']]);
});

test('guest store honours the expiry and only deletes pending requests', async () => {
  const values = new Map();
  const storage = { getItem: k => values.get(k) ?? null, setItem: (k, v) => values.set(k, String(v)), removeItem: k => values.delete(k) };
  const store = createGuestStore({ storage });
  const soon = new Date(Date.now() + 30 * 60 * 1000).toISOString();
  const entry = await store.createRequest(null, { id: ID, address: ADDRESS, amount: '3', expiresAt: soon });
  assert.equal(entry.expiresAt, soon);
  assert.equal(await store.deleteRequest(null, ID), true);
  assert.equal((await store.getRequests()).length, 0);
  assert.equal(await store.deleteRequest(null, ID), false);
  // a paid request is never removed
  const paid = { ...entry, status: 'paid', hash: 'd'.repeat(64), confirmedAt: new Date().toISOString() };
  values.set('aynqora.testnet.workspace.v1', JSON.stringify({ address: ADDRESS, business: null, requests: [paid] }));
  assert.equal(await store.deleteRequest(null, ID), false);
  assert.equal((await store.getRequests()).length, 1);
});
