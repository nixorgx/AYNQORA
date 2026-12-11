import test from 'node:test';
import assert from 'node:assert/strict';
import { createDataService, friendlyRequestError, REQUEST_RATE_LIMIT_MESSAGE, REQUEST_PENDING_LIMIT_MESSAGE } from '../src/data.js';
import { createGuestStore } from '../src/demo-store.js';
import { i18n, LOCALES } from '../src/locale.js';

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
