import test from 'node:test';
import assert from 'node:assert/strict';

// Explore mode must never load or show the private account data of a signed-in user.
const GUEST_ADDRESS = `G${'A'.repeat(55)}`;
const PRIVATE_ADDRESS = `G${'B'.repeat(55)}`;
const WORKSPACE_KEY = 'aynqora.testnet.workspace.v1';
const settle = (ms = 30) => new Promise(resolve => setTimeout(resolve, ms));

function makeStore(initial = {}) {
  const values = new Map(Object.entries(initial));
  return { values, getItem: key => (values.has(key) ? values.get(key) : null), setItem: (key, value) => values.set(key, String(value)), removeItem: key => values.delete(key) };
}

function createEnv({ hash, store, delay = 0 }) {
  const app = { innerHTML: '' };
  const toast = { textContent: '', classList: { add() {}, remove() {} } };
  const listeners = {};
  const doc = {
    activeElement: { isConnected: false },
    body: { classList: { toggle() {} } },
    querySelector: selector => (selector === '#app' ? app : selector === '#toast' ? toast : null),
    addEventListener: (type, handler) => { listeners[type] = handler; },
  };
  const user = { id: 'account-9', email: 'owner@example.com' };
  const calls = [];
  const tables = { ayn_wallets: [{ public_key: PRIVATE_ADDRESS, verified_at: null }] };
  const query = table => {
    calls.push(table);
    const q = {
      select: () => q, eq: () => q, order: () => q,
      limit: () => new Promise(resolve => setTimeout(() => resolve({ data: tables[table] || [], error: null }), delay)),
    };
    return q;
  };
  globalThis.fetch = async () => ({ ok: false, status: 404, json: async () => ({}) });
  globalThis.document = doc;
  globalThis.location = { hash, origin: 'http://127.0.0.1', pathname: '/' };
  globalThis.window = {
    AYNQORA_CONFIG: { supabaseUrl: 'https://example-project.supabase.co', supabasePublishableKey: 'sb_publishable_abcdefghijklmnopqrstuvwxyz' },
    supabase: { createClient: () => ({ from: query, auth: {
      getUser: async () => ({ data: { user }, error: null }),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),
    } }) },
    location: globalThis.location, scrollTo() {}, addEventListener: (type, cb) => { listeners[type] = cb; },
  };
  globalThis.localStorage = store;
  return { app, listeners, calls };
}

test('a signed-in user in explore mode keeps guest data and loads nothing private until leaving explore', async () => {
  const guestRequest = {
    id: 'g1', address: GUEST_ADDRESS, amount: '5', assetCode: 'XLM', assetIssuer: '', memo: 'AYN-G1', concept: 'Solo invitado', network: 'testnet',
    status: 'pending', hash: '', confirmedAt: '', createdAt: new Date().toISOString(), expiresAt: new Date(Date.now() + 86400000).toISOString(),
  };
  const store = makeStore({ [WORKSPACE_KEY]: JSON.stringify({ address: GUEST_ADDRESS, requests: [guestRequest], business: null }) });
  const { app, listeners, calls } = createEnv({ hash: '#/explore/requests', store });
  globalThis.EventSource = class { close() {} };
  try {
    await import(`../src/app.js?explore-private=${Date.now()}`);
    await settle(80);
    assert.deepEqual(calls, [], 'no private table is queried while in explore');
    assert.match(app.innerHTML, /Solo invitado/);
    assert.match(app.innerHTML, new RegExp(`value="${GUEST_ADDRESS}"`));
    assert.doesNotMatch(app.innerHTML, new RegExp(PRIVATE_ADDRESS));

    globalThis.location.hash = '#/app/overview';
    listeners.hashchange();
    await settle(80);
    assert.ok(calls.includes('ayn_wallets'), 'leaving explore loads the private data');
    assert.match(app.innerHTML, new RegExp(PRIVATE_ADDRESS.slice(0, 9)));
    assert.doesNotMatch(app.innerHTML, /Solo invitado/);
  } finally { delete globalThis.fetch; delete globalThis.EventSource; }
});

test('a private load that finishes after entering explore does not leak into the guest view', async () => {
  const store = makeStore({ [WORKSPACE_KEY]: JSON.stringify({ address: GUEST_ADDRESS, requests: [], business: null }) });
  const { app, listeners, calls } = createEnv({ hash: '#/app/wallet', store, delay: 40 });
  try {
    await import(`../src/app.js?explore-race=${Date.now()}`);
    await settle(10);
    assert.ok(calls.includes('ayn_wallets'), 'the private load started');
    globalThis.location.hash = '#/explore/wallet';
    listeners.hashchange();
    await settle(150);
    assert.match(app.innerHTML, new RegExp(GUEST_ADDRESS));
    assert.doesNotMatch(app.innerHTML, new RegExp(PRIVATE_ADDRESS));
  } finally { delete globalThis.fetch; }
});
