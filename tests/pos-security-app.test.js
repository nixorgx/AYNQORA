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
  globalThis.EventSource = class { close() {} };
  globalThis.fetch = async () => ({ ok: false, status: 404, json: async () => ({}) });
  await import(`../src/app.js?${tag}=${Date.now()}`);
  await settle();
  return { app, toast, listeners, storage };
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
