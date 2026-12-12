import test from 'node:test';
import assert from 'node:assert/strict';
import { parseTestnetPaymentUri } from '../src/qr.js';
import { makePaymentUri, getUsdcIssuer, assertSupportedAsset, USDC_TESTNET_ISSUER, PASS_PHRASE } from '../src/utils.js';
import { createGuestStore } from '../src/demo-store.js';
import { createDataService } from '../src/data.js';
import { verifyTestnetPayment, verifyRequest } from '../src/stellar.js';
import { sendTestnetPayment, enableUsdcTrustline } from '../src/wallet.js';
import { loadPublicConfig } from '../scripts/public-config.mjs';

const A = 'G' + 'A'.repeat(55), B = 'G' + 'B'.repeat(55), OTHER_ISSUER = 'G' + 'C'.repeat(55);
const HASH = 'a'.repeat(64);

function makeStorage() {
  const values = new Map();
  return { getItem: k => values.get(k) || null, setItem: (k, v) => values.set(k, String(v)), removeItem: k => values.delete(k) };
}

test('USDC issuer defaults to the Circle Testnet account and can be overridden through config', () => {
  assert.equal(USDC_TESTNET_ISSUER, 'GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5');
  assert.equal(getUsdcIssuer({}), USDC_TESTNET_ISSUER);
  assert.equal(getUsdcIssuer({ usdcIssuer: OTHER_ISSUER }), OTHER_ISSUER);
  assert.throws(() => getUsdcIssuer({ usdcIssuer: 'not-a-key' }), /emisor de USDC no está configurado/);
  assert.throws(() => assertSupportedAsset('USDC', USDC_TESTNET_ISSUER, { usdcIssuer: 'bad' }), /USDC_ISSUER/);
});

test('public config exposes USDC_ISSUER only when set', () => {
  const previous = process.env.USDC_ISSUER;
  try {
    process.env.USDC_ISSUER = OTHER_ISSUER;
    assert.equal(loadPublicConfig('/nonexistent').usdcIssuer, OTHER_ISSUER);
    delete process.env.USDC_ISSUER;
    assert.equal('usdcIssuer' in loadPublicConfig('/nonexistent'), false);
  } finally {
    if (previous === undefined) delete process.env.USDC_ISSUER; else process.env.USDC_ISSUER = previous;
  }
});

test('SEP-7 parsing accepts USDC from the configured issuer and rejects other issuers or assets', () => {
  const uri = makePaymentUri({ address: B, amount: '12.5', memo: 'AQUSDC1', assetCode: 'USDC', assetIssuer: USDC_TESTNET_ISSUER });
  assert.deepEqual(parseTestnetPaymentUri(uri), { destination: B, amount: '12.5', memo: 'AQUSDC1', assetCode: 'USDC', assetIssuer: USDC_TESTNET_ISSUER });
  const wrongIssuer = makePaymentUri({ address: B, amount: '1', assetCode: 'USDC', assetIssuer: OTHER_ISSUER });
  assert.throws(() => parseTestnetPaymentUri(wrongIssuer), /emisor del USDC/);
  const otherAsset = makePaymentUri({ address: B, amount: '1', assetCode: 'EURC', assetIssuer: USDC_TESTNET_ISSUER });
  assert.throws(() => parseTestnetPaymentUri(otherAsset), /XLM y USDC/);
  const noIssuer = new URL(uri); noIssuer.searchParams.delete('asset_issuer');
  assert.throws(() => parseTestnetPaymentUri(noIssuer.toString()), /emisor del USDC/);
  const xlmWithIssuer = new URL(makePaymentUri({ address: B, amount: '1' })); xlmWithIssuer.searchParams.set('asset_issuer', USDC_TESTNET_ISSUER);
  assert.throws(() => parseTestnetPaymentUri(xlmWithIssuer.toString()), /Emisor inesperado/);
  assert.equal(PASS_PHRASE, new URL(uri).searchParams.get('network_passphrase'));
});

test('guest store creates USDC requests and rejects unknown issuers', async () => {
  const store = createGuestStore({ storage: makeStorage() });
  const entry = await store.createRequest(null, { id: '11111111-1111-4111-8111-111111111111', address: A, amount: '20', assetCode: 'USDC', assetIssuer: USDC_TESTNET_ISSUER });
  assert.equal(entry.assetCode, 'USDC');
  assert.equal(entry.assetIssuer, USDC_TESTNET_ISSUER);
  assert.equal(entry.status, 'pending');
  await assert.rejects(() => store.createRequest(null, { id: 'x2', address: A, amount: '1', assetCode: 'USDC', assetIssuer: OTHER_ISSUER }), /emisor/i);
  await assert.rejects(() => store.createRequest(null, { id: 'x3', address: A, amount: '1', assetCode: 'EURC', assetIssuer: USDC_TESTNET_ISSUER }), /XLM y USDC/);
});

test('remote data service applies the same asset rule before inserting', async () => {
  const inserted = [];
  const row = { id: 'one', wallet_address: A, amount: '7.0000000', asset_code: 'USDC', asset_issuer: USDC_TESTNET_ISSUER, memo: 'AQ1', concept: '', created_at: '2026-12-09', status: 'pending' };
  const table = { insert(x) { inserted.push(x); return { select: () => ({ single: async () => ({ data: row, error: null }) }) }; } };
  const db = createDataService({ client: { from: () => table } });
  const id = 'e23e4567-e89b-12d3-a456-426614174000';
  await assert.rejects(() => db.createRequest('u', { id, address: A, amount: '7', assetCode: 'USDC', assetIssuer: OTHER_ISSUER }), /emisor/i);
  assert.equal(inserted.length, 0);
  await db.createRequest('u', { id, address: A, amount: '7', assetCode: 'USDC', assetIssuer: USDC_TESTNET_ISSUER });
  assert.equal(inserted[0].asset_code, 'USDC');
  assert.equal(inserted[0].asset_issuer, USDC_TESTNET_ISSUER);
});

function usdcRequest() {
  const now = new Date();
  return { network: 'testnet', address: A, amount: '5', assetCode: 'USDC', assetIssuer: USDC_TESTNET_ISSUER, memo: 'AQUSDC0001', createdAt: now.toISOString(), expiresAt: new Date(now.getTime() + 86400000).toISOString() };
}
function horizonFor(req, op) {
  return async url => {
    const payload = url.includes('/operations')
      ? { _embedded: { records: [{ type: 'payment', to: req.address, amount: req.amount, ...op }] } }
      : { successful: true, hash: HASH, memo_type: 'text', memo: req.memo, created_at: new Date().toISOString() };
    return { status: 200, ok: true, json: async () => payload };
  };
}

test('proof of payment compares asset code and issuer for USDC', async () => {
  const req = usdcRequest();
  const good = { asset_type: 'credit_alphanum4', asset_code: 'USDC', asset_issuer: USDC_TESTNET_ISSUER };
  assert.equal((await verifyTestnetPayment(req, HASH, horizonFor(req, good))).confirmed, true);
  await assert.rejects(() => verifyTestnetPayment(req, HASH, horizonFor(req, { ...good, asset_issuer: OTHER_ISSUER })), /activo/);
  await assert.rejects(() => verifyTestnetPayment(req, HASH, horizonFor(req, { asset_type: 'native' })), /activo/);
  await assert.rejects(() => verifyTestnetPayment(req, HASH, horizonFor(req, { ...good, asset_code: 'EURC' })), /activo/);
  const xlmReq = { ...req, assetCode: 'XLM', assetIssuer: '' };
  await assert.rejects(() => verifyTestnetPayment(xlmReq, HASH, horizonFor(xlmReq, good)), /activo/);
  await assert.rejects(() => verifyTestnetPayment({ ...req, assetIssuer: OTHER_ISSUER }, HASH, horizonFor(req, good)), /emisor/i);
});

test('demo store marks a USDC request paid only after matching asset code and issuer', async () => {
  const good = { asset_type: 'credit_alphanum4', asset_code: 'USDC', asset_issuer: USDC_TESTNET_ISSUER };
  const id = '55555555-5555-4555-8555-555555555555';
  const input = { id, address: A, amount: '5', assetCode: 'USDC', assetIssuer: USDC_TESTNET_ISSUER };
  let current = null, op = good;
  const store = createGuestStore({ storage: makeStorage(), fetcher: url => horizonFor(current, op)(url) });
  current = await store.createRequest(null, input);
  op = { ...good, asset_issuer: OTHER_ISSUER };
  await assert.rejects(() => store.verifyRequest(id, HASH), /activo/);
  assert.equal((await store.getRequests())[0].status, 'pending');
  op = good;
  assert.equal((await store.verifyRequest(id, HASH)).confirmed, true);
  assert.equal((await store.getRequests())[0].status, 'paid');
});

test('lookup of confirmed payments requires native XLM or the exact USDC issuer', async () => {
  const req = { ...usdcRequest(), createdAt: '2026-12-09T09:00:00Z' };
  const rec = (extra) => ({ type: 'payment', to: A, amount: '5.0000000', transaction_hash: HASH, created_at: '2026-12-09T10:00:00Z', ...extra });
  const mk = records => async url => ({ status: 200, ok: true, json: async () => url.includes('/payments') ? { _embedded: { records } } : { successful: true, memo_type: 'text', memo: req.memo } });
  const good = rec({ asset_type: 'credit_alphanum4', asset_code: 'USDC', asset_issuer: USDC_TESTNET_ISSUER });
  assert.equal((await verifyRequest(req, mk([good])))?.hash, HASH);
  assert.equal(await verifyRequest(req, mk([{ ...good, asset_issuer: OTHER_ISSUER }])), null);
  const xlmReq = { ...req, assetCode: 'XLM', assetIssuer: '' };
  assert.equal(await verifyRequest(xlmReq, mk([rec({ asset_type: 'credit_alphanum4', asset_code: 'XLM', asset_issuer: OTHER_ISSUER })])), null);
});

// ---- wallet mocks -------------------------------------------------------
function walletHarness({ source = { balances: [{ asset_type: 'native', balance: '50' }], subentry_count: 0 }, sourceError, dest, signedHash = 'a', walletAddress = A, submit } = {}) {
  const ops = [];
  const unsigned = { hash: () => Buffer.from('a'.repeat(64), 'hex'), toXDR: () => 'unsigned' };
  function Builder() { return { addOperation(o) { ops.push(o); return this; }, addMemo() { return this; }, setTimeout() { return this; }, build: () => unsigned }; }
  Builder.fromXDR = () => ({ hash: () => Buffer.from(signedHash.repeat(64), 'hex') });
  class Asset { constructor(code, issuer) { this.code = code; this.issuer = issuer; } static native() { return { native: true }; } }
  const sdk = {
    StrKey: { isValidEd25519PublicKey: () => true }, Horizon: { Server: class {} }, Asset, Networks: { TESTNET: 'p' },
    TransactionBuilder: Builder, Memo: { text: () => ({}) },
    Operation: { changeTrust: o => ({ type: 'changeTrust', ...o }), payment: o => ({ type: 'payment', ...o }), createAccount: o => ({ type: 'createAccount', ...o }) },
  };
  const signCalls = [];
  const api = {
    isConnected: async () => ({ isConnected: true }), requestAccess: async () => ({ address: walletAddress }),
    getNetworkDetails: async () => ({ network: 'TESTNET', networkPassphrase: PASS_PHRASE }),
    signTransaction: async (xdr, opts) => { signCalls.push(opts); return { signedTxXdr: 'signed' }; },
  };
  const server = {
    loadAccount: async a => {
      if (a === A) { if (sourceError) throw sourceError; return source; }
      if (dest === null) throw Object.assign(new Error('nf'), { response: { status: 404 } });
      return dest || { balances: [] };
    },
    fetchBaseFee: async () => 100,
    submitTransaction: submit || (async () => ({ successful: true, hash: 'a'.repeat(64), ledger: 7 })),
  };
  return { sdk, api, server, ops, signCalls };
}

test('changeTrust is signed in the wallet for the configured USDC issuer on Testnet', async () => {
  const h = walletHarness();
  const result = await enableUsdcTrustline({ source: A }, h);
  assert.equal(result.alreadyEnabled, false);
  assert.equal(result.network, 'testnet');
  assert.equal(h.ops.length, 1);
  assert.equal(h.ops[0].type, 'changeTrust');
  assert.equal(h.ops[0].asset.code, 'USDC');
  assert.equal(h.ops[0].asset.issuer, USDC_TESTNET_ISSUER);
  assert.deepEqual(h.signCalls[0], { networkPassphrase: PASS_PHRASE, address: A });
});

test('changeTrust refuses mismatched wallet, changed signed hash, missing issuer config and wrong network', async () => {
  await assert.rejects(() => enableUsdcTrustline({ source: A }, walletHarness({ walletAddress: B })), /no coincide/);
  await assert.rejects(() => enableUsdcTrustline({ source: A }, walletHarness({ signedHash: 'c' })), /diferente a la revisada/);
  await assert.rejects(() => enableUsdcTrustline({ source: A }, { ...walletHarness(), config: { usdcIssuer: 'bad' } }), /USDC_ISSUER/);
  const h = walletHarness();
  h.api.getNetworkDetails = async () => ({ network: 'PUBLIC', networkPassphrase: 'Public Global Stellar Network ; September 2015' });
  await assert.rejects(() => enableUsdcTrustline({ source: A }, h), /Testnet/);
  assert.equal(h.ops.length, 0);
});

test('changeTrust reports clear errors for inactive accounts, low reserve and existing trustline', async () => {
  const notFound = Object.assign(new Error('nf'), { response: { status: 404 } });
  await assert.rejects(() => enableUsdcTrustline({ source: A }, walletHarness({ sourceError: notFound })), /no está activa/);
  const poor = { balances: [{ asset_type: 'native', balance: '1.4' }], subentry_count: 0 };
  await assert.rejects(() => enableUsdcTrustline({ source: A }, walletHarness({ source: poor })), /0\.5 XLM/);
  const has = { balances: [{ asset_type: 'native', balance: '50' }, { asset_type: 'credit_alphanum4', asset_code: 'USDC', asset_issuer: USDC_TESTNET_ISSUER, balance: '3' }], subentry_count: 1 };
  const h = walletHarness({ source: has });
  assert.deepEqual(await enableUsdcTrustline({ source: A }, h), { alreadyEnabled: true, network: 'testnet' });
  assert.equal(h.ops.length, 0);
  const failing = walletHarness({ submit: async () => { throw { response: { data: { extras: { result_codes: { transaction: 'tx_failed', operations: ['op_low_reserve'] } } } } }; } });
  await assert.rejects(() => enableUsdcTrustline({ source: A }, failing), /reserva mínima/);
});

test('USDC payment needs a destination trustline and a sender trustline with balance', async () => {
  const sender = { balances: [{ asset_type: 'native', balance: '50' }, { asset_type: 'credit_alphanum4', asset_code: 'USDC', asset_issuer: USDC_TESTNET_ISSUER, balance: '10' }], subentry_count: 1 };
  const params = { source: A, destination: B, amount: '4', assetCode: 'USDC', assetIssuer: USDC_TESTNET_ISSUER };
  await assert.rejects(() => sendTestnetPayment(params, walletHarness({ source: sender, dest: { balances: [{ asset_type: 'native', balance: '9' }] } })), /línea de confianza con USDC/);
  const destOk = { balances: [{ asset_type: 'native', balance: '9' }, { asset_type: 'credit_alphanum4', asset_code: 'USDC', asset_issuer: USDC_TESTNET_ISSUER, balance: '0' }] };
  const ok = walletHarness({ source: sender, dest: destOk });
  assert.equal((await sendTestnetPayment(params, ok)).confirmed, true);
  assert.equal(ok.ops[0].type, 'payment');
  assert.equal(ok.ops[0].asset.code, 'USDC');
  await assert.rejects(() => sendTestnetPayment(params, walletHarness({ dest: destOk })), /línea de confianza con USDC/);
});
