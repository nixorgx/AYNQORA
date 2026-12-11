import test from 'node:test';
import assert from 'node:assert/strict';

// Integration tests of the security-review fixes in the Cobrar (POS) view, driven through src/app.js.
const A = `G${'A'.repeat(55)}`;
const WORKSPACE_KEY = 'aynqora.testnet.workspace.v1';
const settle = (ms = 30) => new Promise(resolve => setTimeout(resolve, ms));

function makeStorage(initial = {}) {
  const values = new Map(Object.entries(initial));
  return { values, getItem: key => values.has(key) ? values.get(key) : null, setItem: (key, value) => values.set(key, String(value)), removeItem: key => values.delete(key) };
}
const exploreStorage = () => makeStorage({ [WORKSPACE_KEY]: JSON.stringify({ address: A, requests: [], business: null }) });
const savedRequests = storage => JSON.parse(storage.values.get(WORKSPACE_KEY)).requests;

function createDocument() {
  const app = { innerHTML: '' };
  const toast = { textContent: '', classList: { add() {}, remove() {} } };
  const listeners = {};
  const doc = {
    activeElement: { isConnected: false },
    body: { classList: { toggle() {} } },
    querySelector(selector) { return selector === '#app' ? app : selector === '#toast' ? toast : null; },
    addEventListener(type, handler) { listeners[type] = handler; },
  };
  return { doc, app, toast, listeners };
}
function click(listeners, action, data = {}) {
  const button = { dataset: { action, ...data } };
  return listeners.click({ target: { closest: selector => selector === '[data-action]' ? button : null } });
}
const pressEscape = listeners => listeners.keydown({ key: 'Escape', target: {}, preventDefault() {} });

async function openCharge(tag, { storage = exploreStorage(), hash = '#/explore/charge' } = {}) {
  const { doc, app, toast, listeners } = createDocument();
  globalThis.document = doc;
  globalThis.location = { hash, origin: 'http://127.0.0.1', pathname: '/' };
  globalThis.window = { AYNQORA_CONFIG: {}, location: globalThis.location, scrollTo() {}, addEventListener(type, cb) { listeners[type] = cb; } };
  globalThis.localStorage = storage;
  const sources = [];
  const network = { handler: null }; // the watcher keeps the fetch it saw at import time, so route through a swappable handler
  globalThis.EventSource = class { constructor() { sources.push(this); } close() {} };
  globalThis.fetch = async (...args) => network.handler ? network.handler(...args) : { ok: false, status: 404, json: async () => ({}) };
  await import(`../src/app.js?${tag}=${Date.now()}`);
  await settle();
  return { app, toast, listeners, storage, sources, network };
}
const closeCharge = () => { delete globalThis.EventSource; delete globalThis.fetch; delete globalThis.confirm; };
async function typeAndGenerate(listeners, keys) {
  for (const key of keys) await click(listeners, 'pos-key', { key });
  await click(listeners, 'pos-generate');
  await settle();
}

// ---- M2 ----
test('Cobrar creates a 30-minute request and cancelling it (button or confirmed Escape) removes it', async () => {
  const { app, listeners, storage } = await openCharge('pos-cancel-flow');
  try {
    await typeAndGenerate(listeners, '4');
    const [request] = savedRequests(storage);
    const lifetime = Date.parse(request.expiresAt) - Date.parse(request.createdAt);
    assert.ok(lifetime > 29 * 60 * 1000 && lifetime <= 30 * 60 * 1000 + 1000, `lifetime ${lifetime}`);
    assert.match(app.innerHTML, /pos-waiting-screen/);

    // Escape asks first; declining keeps the QR and the request.
    globalThis.confirm = () => false;
    pressEscape(listeners);
    await settle();
    assert.match(app.innerHTML, /pos-waiting-screen/);
    assert.equal(savedRequests(storage).length, 1);

    globalThis.confirm = () => true;
    pressEscape(listeners);
    await settle();
    assert.doesNotMatch(app.innerHTML, /pos-overlay/);
    assert.equal(savedRequests(storage).length, 0);

    // The "Volver al teclado" button cancels too.
    await typeAndGenerate(listeners, '5');
    assert.equal(savedRequests(storage).length, 1);
    await click(listeners, 'pos-cancel');
    await settle();
    assert.doesNotMatch(app.innerHTML, /pos-overlay/);
    assert.equal(savedRequests(storage).length, 0);
  } finally { closeCharge(); }
});

// ---- L4: the POS state does not outlive the route or the session ----
test('leaving Cobrar clears the finished sale so it does not reappear on return', async () => {
  const hash = 'd'.repeat(64);
  const { app, listeners, storage, sources, network } = await openCharge('pos-leave-route');
  try {
    await typeAndGenerate(listeners, '7');
    const [request] = savedRequests(storage);
    network.handler = async url => {
      const body = String(url).endsWith(`/transactions/${hash}`)
        ? { hash, successful: true, memo_type: 'text', memo: request.memo, created_at: new Date().toISOString() }
        : String(url).includes(`/transactions/${hash}/operations`)
          ? { _embedded: { records: [{ type: 'payment', to: A, asset_type: 'native', amount: '7' }] } } : null;
      return body ? { ok: true, status: 200, json: async () => body } : { ok: false, status: 404, json: async () => ({}) };
    };
    sources.at(-1).onmessage({ data: JSON.stringify({ type: 'payment', id: '1', paging_token: '1', to: A, amount: '7', asset_type: 'native', transaction_hash: hash }) });
    await settle(80);
    assert.match(app.innerHTML, /pos-paid-title/);

    globalThis.location.hash = '#/explore/wallet';
    listeners.hashchange();
    globalThis.location.hash = '#/explore/charge';
    listeners.hashchange();
    await settle();
    assert.doesNotMatch(app.innerHTML, /pos-overlay|pos-paid-title/);
    assert.match(app.innerHTML, /<output id="pos-amount"[^>]*>0<\/output>/);
  } finally { closeCharge(); }
});

test('switching context cancels a pending equivalent preview', async () => {
  const { app, listeners } = await openSignedIn('pos-preview-forget');
  try {
    await click(listeners, 'pos-key', { key: '5' });
    listeners.change({ target: { name: 'pos-currency', value: 'USD' } }); // schedules the 350 ms oracle preview
    globalThis.location.hash = '#/explore/charge';
    listeners.hashchange(); // forgets the private context before the timer fires
    await settle(700);
    // A preview left running would have failed against the oracle and flagged it as down for the guest view.
    assert.doesNotMatch(app.innerHTML, /pos-oracle-note/);
    assert.match(app.innerHTML, /<output id="pos-amount"[^>]*>0<\/output>/);
  } finally { closeCharge(); }
});

// ---- M3: results that arrive after the session changed are dropped ----
async function openSignedIn(tag, { hash = '#/app/charge', storage = exploreStorage() } = {}) {
  const { doc, app, toast, listeners } = createDocument();
  const gate = {};
  gate.promise = new Promise(resolve => { gate.open = resolve; });
  const inserts = [];
  const rows = { ayn_wallets: [{ public_key: A, verified_at: '2026-01-01T00:00:00Z' }], ayn_payment_requests: [] };
  const query = table => {
    const q = {
      select: () => q, eq: () => q, order: () => q,
      limit: () => Promise.resolve({ data: rows[table] || [], error: null }),
      insert: payload => {
        inserts.push(payload);
        const row = { ...payload, amount: String(payload.amount), created_at: new Date().toISOString(), expires_at: payload.expires_at || new Date(Date.now() + 6048e5).toISOString() };
        return { select: () => ({ single: () => gate.promise.then(() => ({ data: row, error: null })) }) };
      },
    };
    return q;
  };
  const auth = {};
  const user = { id: 'account-pos', email: 'merchant@example.com' };
  globalThis.document = doc;
  globalThis.location = { hash, origin: 'http://127.0.0.1', pathname: '/', host: '127.0.0.1' };
  globalThis.window = {
    AYNQORA_CONFIG: { supabaseUrl: 'https://example-project.supabase.co', supabasePublishableKey: 'sb_publishable_abcdefghijklmnopqrstuvwxyz' },
    supabase: { createClient: () => ({ from: query, rpc: async () => ({ data: null, error: null }), auth: {
      getUser: async () => ({ data: { user }, error: null }),
      onAuthStateChange: callback => { auth.emit = callback; return { data: { subscription: { unsubscribe() {} } } }; },
    } }) },
    location: globalThis.location, scrollTo() {}, addEventListener: (type, cb) => { listeners[type] = cb; },
  };
  globalThis.localStorage = storage;
  globalThis.EventSource = class { close() {} };
  globalThis.fetch = async () => ({ ok: false, status: 404, json: async () => ({}) });
  await import(`../src/app.js?${tag}=${Date.now()}`);
  await settle(60);
  return { app, toast, listeners, auth, gate, inserts, storage };
}

test('a charge created after the session was left is not applied to the new context', async () => {
  const { app, listeners, gate, inserts } = await openSignedIn('pos-session-change');
  try {
    assert.match(app.innerHTML, /<h1 id="pos-title">Cobrar<\/h1>/);
    await click(listeners, 'pos-key', { key: '4' });
    const pending = click(listeners, 'pos-generate');
    await settle();
    assert.equal(inserts.length, 1, 'the request was sent');
    // The merchant leaves for the guest explore mode (which has the same wallet address) while the insert is in flight.
    globalThis.location.hash = '#/explore/charge';
    listeners.hashchange();
    await settle();
    gate.open();
    await pending;
    await settle();
    assert.doesNotMatch(app.innerHTML, /pos-overlay/);
    assert.match(app.innerHTML, /<output id="pos-amount"[^>]*>0<\/output>/);
  } finally { gate.open(); closeCharge(); }
});
