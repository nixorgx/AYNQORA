import test from 'node:test';
import assert from 'node:assert/strict';
import { setActiveWalletApi, getActiveWalletApi } from '../src/wallet-kit.js';

const ADDRESS = `G${'A'.repeat(55)}`;
const settle = (ms = 60) => new Promise(resolve => setTimeout(resolve, ms));

function mount(hash) {
  const app = { innerHTML: '' };
  const toast = { textContent: '', classList: { add() {}, remove() {} } };
  const listeners = {};
  const auth = {};
  const doc = {
    activeElement: { isConnected: false },
    body: { classList: { toggle() {} } },
    querySelector: selector => (selector === '#app' ? app : selector === '#toast' ? toast : null),
    addEventListener: (type, handler) => { listeners[type] = handler; },
  };
  const user = { id: 'account-3', email: 'merchant@example.com' };
  const tables = { ayn_wallets: [{ public_key: ADDRESS, verified_at: null }] };
  const query = table => { const q = { select: () => q, eq: () => q, order: () => q, limit: () => Promise.resolve({ data: tables[table] || [], error: null }) }; return q; };
  globalThis.fetch = async () => ({ ok: false, status: 404, json: async () => ({}) });
  globalThis.document = doc;
  globalThis.location = { hash, origin: 'http://127.0.0.1', pathname: '/', host: '127.0.0.1' };
  globalThis.window = {
    AYNQORA_CONFIG: { supabaseUrl: 'https://example-project.supabase.co', supabasePublishableKey: 'sb_publishable_abcdefghijklmnopqrstuvwxyz' },
    supabase: { createClient: () => ({ from: query, auth: {
      getUser: async () => ({ data: { user }, error: null }),
      onAuthStateChange: callback => { auth.emit = callback; return { data: { subscription: { unsubscribe() {} } } }; },
    } }) },
    location: globalThis.location, scrollTo() {}, addEventListener: (type, cb) => { listeners[type] = cb; },
  };
  globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
  return { app, listeners, auth };
}

test('the wallet page does not offer the ownership verification when the active wallet cannot sign messages', async () => {
  const { app, listeners } = mount('#/app/wallet');
  try {
    await import(`../src/app.js?ownership-blocked=${Date.now()}`);
    await settle();
    // Connected after the session loaded (loading a different user drops any earlier wallet session).
    setActiveWalletApi({ kind: 'wallet-kit', walletName: 'Albedo', supportsSignMessage: false, signMessage: async () => { throw new Error('no'); } });
    await listeners.hashchange?.();
    assert.match(app.innerHTML, /ownership-panel/);
    assert.match(app.innerHTML, /La billetera Albedo no permite firmar mensajes/);
    assert.doesNotMatch(app.innerHTML, /data-action="verify-ownership"/);
    assert.doesNotMatch(app.innerHTML, /Actualiza Varial/);
  } finally { setActiveWalletApi(null); delete globalThis.fetch; }
});

test('with a wallet that can sign (or none connected yet) the verification button is offered', async () => {
  const { app, listeners } = mount('#/app/wallet');
  try {
    await import(`../src/app.js?ownership-ok=${Date.now()}`);
    await settle();
    setActiveWalletApi({ kind: 'wallet-kit', walletName: 'Varial', supportsSignMessage: true, signMessage: async () => ({}) });
    await listeners.hashchange?.();
    assert.match(app.innerHTML, /data-action="verify-ownership"/);
    assert.doesNotMatch(app.innerHTML, /no permite firmar mensajes/);
  } finally { setActiveWalletApi(null); delete globalThis.fetch; }
});

test('signing out disconnects the active wallet and clears the wallet session', async () => {
  const { auth } = mount('#/app/overview');
  const calls = [];
  const wallet = { kind: 'wallet-kit', disconnect: async () => { calls.push('disconnect'); } };
  try {
    await import(`../src/app.js?wallet-signout=${Date.now()}`);
    await settle();
    setActiveWalletApi(wallet);
    assert.equal(getActiveWalletApi(), wallet);
    auth.emit('SIGNED_OUT');
    await settle(10);
    assert.deepEqual(calls, ['disconnect']);
    assert.notEqual(getActiveWalletApi(), wallet);
  } finally { setActiveWalletApi(null); delete globalThis.fetch; }
});

test('a wallet whose disconnect fails or does not exist is still dropped on sign-out', async () => {
  const { auth } = mount('#/app/overview');
  try {
    await import(`../src/app.js?wallet-signout-fail=${Date.now()}`);
    await settle();
    const failing = { disconnect: async () => { throw new Error('already closed'); } };
    setActiveWalletApi(failing);
    auth.emit('SIGNED_OUT');
    await settle(10);
    assert.notEqual(getActiveWalletApi(), failing);
    const legacy = {};
    setActiveWalletApi(legacy);
    auth.emit('SIGNED_OUT');
    await settle(10);
    assert.notEqual(getActiveWalletApi(), legacy);
  } finally { setActiveWalletApi(null); delete globalThis.fetch; }
});

test('the wallet session is also dropped when the user context changes (explore toggle) so the next user starts clean', async () => {
  const { listeners } = mount('#/app/overview');
  const calls = [];
  try {
    await import(`../src/app.js?wallet-mode=${Date.now()}`);
    await settle();
    setActiveWalletApi({ disconnect: async () => { calls.push('disconnect'); } });
    globalThis.location.hash = '#/explore/overview';
    listeners.hashchange();
    await settle(10);
    assert.deepEqual(calls, ['disconnect']);
  } finally { setActiveWalletApi(null); delete globalThis.fetch; }
});
