// /api/escrow-* handlers with injected env/fetch/clock. Supabase, Trustless Work and Horizon are SIMULATED in memory;
// TW fixtures follow the v2 docs and were never checked against the real API (no key, no network).
import test from 'node:test';
import assert from 'node:assert/strict';
import { createEscrowActionHandler } from '../api/escrow-action.js';
import { createEscrowSubmitHandler, evaluateIntent } from '../api/escrow-submit.js';
import { createEscrowSyncHandler } from '../api/escrow-sync.js';
import { isTransitionAllowed } from '../api/_lib/escrow-rules.js';
import {
  ENV, MERCHANT_USER, PAYER_USER, OTHER_USER, ESCROW_ID, INTENT_ID, CONTRACT, NOW, merchant, payer,
  escrowRow, fundedRow, onchainEscrow, unsignedXdr, signXdr, jsonResponse, problem,
} from './escrow-fixtures.js';

const SUPA = 'https://valid-project.supabase.co';
const TW = 'https://beta.api.trustlesswork.com';
const TOKENS = { ['Bearer merchant-token-' + 'x'.repeat(20)]: MERCHANT_USER, ['Bearer payer-token-' + 'x'.repeat(20)]: PAYER_USER, ['Bearer other-token-' + 'x'.repeat(20)]: OTHER_USER };
const tokenOf = user => Object.keys(TOKENS).find(key => TOKENS[key] === user);

function world({ row = escrowRow(), verified = true, onchain = onchainEscrow(), balance = 5, horizonOk = true } = {}) {
  const state = {
    rows: row ? [{ ...row }] : [], verified, intents: [], events: [], rpc: [], calls: [], onchain, balance, horizonOk,
    twBuild: action => { const u = unsignedXdr(action === 'deliver' ? merchant : payer, action); state.lastUnsigned = u; return jsonResponse(200, { unsignedXdr: u.xdr, txHash: u.hash, ...(action === 'deploy' ? { contractId: CONTRACT } : {}) }); },
    twSend: () => jsonResponse(200, { txHash: state.intents[0]?.tx_hash, ledger: 123, code: 'STELLAR_TX_SUBMITTED', message: 'ok' }),
    intentInsert: null,
  };
  state.fetch = async (url, options = {}) => {
    assert.equal(options.redirect, 'error', 'every upstream call refuses redirects');
    const method = options.method || 'GET';
    const u = new URL(url);
    state.calls.push(method + ' ' + u.origin + u.pathname);
    if (u.origin === SUPA) return supabase(state, u, method, options);
    if (u.origin === TW) {
      assert.equal(options.headers['x-api-key'], ENV.TRUSTLESS_WORK_API_KEY);
      if (u.pathname === '/stellar/send-transaction') return state.twSend(JSON.parse(options.body));
      if (u.pathname.endsWith('/escrow-balances')) return jsonResponse(200, [{ address: CONTRACT, balance: state.balance, decimals: 7 }]);
      if (method === 'GET') return state.onchain ? jsonResponse(200, state.onchain) : jsonResponse(404, problem(404, 'ESCROW_NOT_FOUND'));
      const action = { deploy: 'deploy', fund: 'fund', 'change-milestone-status': 'deliver', 'approve-and-release-milestones': 'approve_release', dispute: 'dispute' }[u.pathname.split('/').pop()];
      state.lastPayload = JSON.parse(options.body);
      return state.twBuild(action);
    }
    if (u.origin === 'https://horizon-testnet.stellar.org') {
      const hash = u.pathname.split('/').pop();
      const intent = state.intents.find(i => i.tx_hash === hash);
      return state.horizonOk && intent ? jsonResponse(200, { hash, successful: true, source_account: intent.signer }) : jsonResponse(404, {});
    }
    throw new Error('unexpected fetch ' + url);
  };
  return state;
}

function supabase(state, u, method, options) {
  const path = u.pathname;
  const q = key => u.searchParams.get(key);
  if (path === '/auth/v1/user') {
    const user = TOKENS[options.headers.Authorization];
    return user ? jsonResponse(200, { id: user }) : jsonResponse(401, {});
  }
  if (path === '/rest/v1/ayn_escrow_requests' && method === 'GET') return jsonResponse(200, state.rows.filter(r => 'eq.' + r.id === q('id')));
  if (path === '/rest/v1/ayn_escrow_requests' && method === 'PATCH') {
    const row = state.rows.find(r => 'eq.' + r.id === q('id'));
    const cutoff = q('or').match(/lt\.([^)]+)\)/)[1];
    if (!row || (row.last_synced_at && row.last_synced_at >= cutoff)) return jsonResponse(200, []);
    row.last_synced_at = JSON.parse(options.body).last_synced_at;
    return jsonResponse(200, [{ id: row.id }]);
  }
  if (path === '/rest/v1/ayn_wallets') return jsonResponse(200, state.verified ? [{ verified_at: '2026-12-01T00:00:00Z' }] : []);
  if (path === '/rest/v1/ayn_escrow_intents' && method === 'POST') {
    if (state.intentInsert) return state.intentInsert();
    const intent = { ...JSON.parse(options.body), submitted_at: null };
    state.intents.push(intent);
    return jsonResponse(201, null);
  }
  if (path === '/rest/v1/ayn_escrow_intents' && method === 'GET') {
    let list = state.intents.filter(i => (!q('id') || 'eq.' + i.id === q('id')) && (!q('user_id') || 'eq.' + i.user_id === q('user_id')) &&
      (!q('escrow_id') || 'eq.' + i.escrow_id === q('escrow_id')) && (!q('action') || 'eq.' + i.action === q('action')) &&
      (q('submitted_at') !== 'not.is.null' || i.submitted_at));
    return jsonResponse(200, list);
  }
  if (path === '/rest/v1/ayn_escrow_intents' && method === 'PATCH') {
    const intent = state.intents.find(i => 'eq.' + i.id === q('id') && 'eq.' + i.user_id === q('user_id'));
    if (!intent || intent.submitted_at || intent.expires_at <= q('expires_at').slice(3)) return jsonResponse(200, []);
    intent.submitted_at = JSON.parse(options.body).submitted_at;
    return jsonResponse(200, [intent]);
  }
  if (path === '/rest/v1/ayn_escrow_events' && method === 'GET') {
    return jsonResponse(200, state.events.filter(e => 'eq.' + e.escrow_id === q('escrow_id') && e.action === 'fund' && e.confirmed));
  }
  if (path === '/rest/v1/ayn_escrow_events' && method === 'POST') {
    const event = JSON.parse(options.body);
    const existing = state.events.find(e => e.tx_hash === event.tx_hash);
    if (existing && event.confirmed) Object.assign(existing, event);
    else if (!existing) state.events.push(event);
    return jsonResponse(201, null);
  }
  if (path === '/rest/v1/rpc/ayn_escrow_apply_sync') {
    const args = JSON.parse(options.body);
    state.rpc.push(args);
    const row = state.rows.find(r => r.id === args.p_id && r.status === args.p_expected_status);
    if (!row || !isTransitionAllowed(args.p_expected_status, args.p_new_status)) return jsonResponse(200, false);
    Object.assign(row, { status: args.p_new_status, contract_id: row.contract_id || args.p_contract_id,
      payer_address: row.payer_address || args.p_payer_address, payer_user_id: row.payer_user_id || args.p_payer_user_id });
    return jsonResponse(200, true);
  }
  throw new Error('unexpected supabase ' + method + ' ' + path);
}

async function call(handler, state, { body, user, env = ENV, method = 'POST', origin = 'https://aynqora.vercel.app' } = {}) {
  const res = { statusCode: 0, headers: {}, setHeader(k, v) { this.headers[k] = v; }, end(text) { this.body = JSON.parse(text); } };
  const headers = { origin, host: 'aynqora.vercel.app' };
  if (user) headers.authorization = tokenOf(user);
  await handler({ method, headers, body }, res);
  return res;
}
const deps = (state, env = ENV, now = NOW) => ({ env, fetchImpl: state.fetch, now: () => now });
const action = (state, opts) => call(createEscrowActionHandler(deps(state, opts.env)), state, opts);
const submit = (state, opts, now) => call(createEscrowSubmitHandler(deps(state, ENV, now)), state, opts);
const sync = (state, opts) => call(createEscrowSyncHandler(deps(state)), state, opts);

test('feature flag off: every endpoint answers 503 without any upstream call', async () => {
  const state = world();
  const env = { ...ENV, TRUSTLESS_WORK_API_KEY: '' };
  for (const make of [createEscrowActionHandler, createEscrowSubmitHandler, createEscrowSyncHandler]) {
    const res = await call(make(deps(state, env)), state, { body: { escrowId: ESCROW_ID }, user: PAYER_USER });
    assert.equal(res.statusCode, 503);
    assert.equal(res.body.code, 'escrow_disabled');
    assert.doesNotMatch(JSON.stringify(res.body), /TRUSTLESS|key/i);
  }
  assert.deepEqual(state.calls, []);
});

test('no session, bad method or foreign origin are rejected before reaching TW', async () => {
  const state = world();
  const body = { escrowId: ESCROW_ID, action: 'deploy', signer: payer.address };
  assert.equal((await action(state, { body })).statusCode, 401);
  assert.equal((await action(state, { body, user: PAYER_USER, method: 'GET' })).statusCode, 405);
  assert.equal((await action(state, { body, user: PAYER_USER, origin: 'https://evil.example' })).statusCode, 403);
  assert.equal((await call(createEscrowActionHandler(deps(state)), state, { body, user: null })).statusCode, 401);
  assert.ok(state.calls.every(c => !c.includes(TW)));
});

test('deploy happy path: server-built payload, intent stored with predicted contract', async () => {
  const state = world();
  const res = await action(state, { body: { escrowId: ESCROW_ID, action: 'deploy', signer: payer.address, roles: { receiver: 'G-attacker' }, amount: 1 }, user: PAYER_USER });
  assert.equal(res.statusCode, 201, JSON.stringify(res.body));
  assert.equal(res.body.contractId, CONTRACT);
  assert.equal(state.lastPayload.roles.receiver, merchant.address, 'client roles/amount are ignored');
  assert.equal(state.lastPayload.amount, 5);
  assert.equal(state.intents.length, 1);
  assert.equal(state.intents[0].predicted_contract_id, CONTRACT);
  assert.equal(state.intents[0].user_id, PAYER_USER);
  assert.equal(Date.parse(state.intents[0].expires_at) - NOW, 10 * 60 * 1000);
});

test('wrong role, unverified merchant and invalid state are refused', async () => {
  let state = world();
  assert.equal((await action(state, { body: { escrowId: ESCROW_ID, action: 'deploy', signer: payer.address }, user: MERCHANT_USER })).statusCode, 403);
  state = world({ row: fundedRow({ status: 'awaiting_funding' }) });
  assert.equal((await action(state, { body: { escrowId: ESCROW_ID, action: 'fund', signer: payer.address }, user: OTHER_USER })).statusCode, 403);
  state = world({ row: fundedRow() });
  assert.equal((await action(state, { body: { escrowId: ESCROW_ID, action: 'deliver', signer: payer.address }, user: PAYER_USER })).statusCode, 403);
  assert.equal((await action(state, { body: { escrowId: ESCROW_ID, action: 'approve_release', signer: merchant.address }, user: MERCHANT_USER })).statusCode, 403);
  assert.equal((await action(state, { body: { escrowId: ESCROW_ID, action: 'fund', signer: payer.address }, user: PAYER_USER })).statusCode, 409);
  state = world({ verified: false });
  assert.equal((await action(state, { body: { escrowId: ESCROW_ID, action: 'deploy', signer: payer.address }, user: PAYER_USER })).statusCode, 409);
  state = world({ row: null });
  assert.equal((await action(state, { body: { escrowId: ESCROW_ID, action: 'deploy', signer: payer.address }, user: PAYER_USER })).statusCode, 404);
  assert.equal(state.intents.length, 0);
});

test('unexpected TW transaction (wrong source or hash) is never handed to the wallet', async () => {
  let state = world();
  state.twBuild = () => { const u = unsignedXdr(merchant); return jsonResponse(200, { unsignedXdr: u.xdr, txHash: u.hash, contractId: CONTRACT }); };
  let res = await action(state, { body: { escrowId: ESCROW_ID, action: 'deploy', signer: payer.address }, user: PAYER_USER });
  assert.equal(res.statusCode, 502);
  state = world();
  state.twBuild = () => { const u = unsignedXdr(payer); return jsonResponse(200, { unsignedXdr: u.xdr, txHash: 'f'.repeat(64), contractId: CONTRACT }); };
  res = await action(state, { body: { escrowId: ESCROW_ID, action: 'deploy', signer: payer.address }, user: PAYER_USER });
  assert.equal(res.statusCode, 502);
  assert.equal(state.intents.length, 0);
  state = world();
  state.twBuild = () => jsonResponse(422, problem(422, 'ESCROW_AMOUNT_CANNOT_BE_ZERO'));
  res = await action(state, { body: { escrowId: ESCROW_ID, action: 'deploy', signer: payer.address }, user: PAYER_USER });
  assert.equal(res.statusCode, 422);
  assert.doesNotMatch(res.body.message, /secret upstream detail/);
});

test('database rate limit maps to 429', async () => {
  const state = world();
  state.intentInsert = () => jsonResponse(400, { message: 'ayn_escrow_rate_limited' });
  const res = await action(state, { body: { escrowId: ESCROW_ID, action: 'deploy', signer: payer.address }, user: PAYER_USER });
  assert.equal(res.statusCode, 429);
});

async function preparedDeploy() {
  const state = world();
  const res = await action(state, { body: { escrowId: ESCROW_ID, action: 'deploy', signer: payer.address }, user: PAYER_USER });
  assert.equal(res.statusCode, 201);
  state.intents[0].id = INTENT_ID;
  return { state, unsigned: state.lastUnsigned };
}

test('submit + sync happy path links the contract and binds the payer', async () => {
  const { state, unsigned } = await preparedDeploy();
  state.twSend = () => jsonResponse(200, { txHash: unsigned.hash, ledger: 77, contractId: CONTRACT, escrow: {} });
  const res = await submit(state, { body: { intentId: INTENT_ID, signedXdr: signXdr(unsigned, payer) }, user: PAYER_USER });
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));
  assert.equal(res.body.txHash, unsigned.hash);
  assert.equal(res.body.escrowStatus, 'awaiting_funding');
  assert.equal(state.rows[0].contract_id, CONTRACT);
  assert.equal(state.rows[0].payer_address, payer.address);
  assert.equal(state.rows[0].payer_user_id, PAYER_USER);
  assert.equal(state.events[0].action, 'deploy');
});

test('submit rejects reused, expired, foreign, unsigned or hash-mismatched intents', async () => {
  const { state, unsigned } = await preparedDeploy();
  const signed = signXdr(unsigned, payer);
  assert.equal((await submit(state, { body: { intentId: INTENT_ID, signedXdr: signed }, user: OTHER_USER })).statusCode, 404);
  const tampered = Buffer.from(unsigned.body); tampered[tampered.length - 2] ^= 1;
  const mismatch = await submit(state, { body: { intentId: INTENT_ID, signedXdr: signXdr(unsigned, payer, { bodyOverride: tampered }) }, user: PAYER_USER });
  assert.equal(mismatch.statusCode, 400);
  assert.match(mismatch.body.message, /no coincide/);
  assert.equal((await submit(state, { body: { intentId: INTENT_ID, signedXdr: signXdr(unsigned, merchant) }, user: PAYER_USER })).statusCode, 400);
  assert.equal((await submit(state, { body: { intentId: INTENT_ID, signedXdr: unsigned.xdr }, user: PAYER_USER })).statusCode, 400);
  assert.equal((await submit(state, { body: { intentId: INTENT_ID, signedXdr: signed }, user: PAYER_USER }, NOW + 11 * 60 * 1000)).statusCode, 410);
  assert.ok(state.calls.every(c => !c.endsWith('/stellar/send-transaction')), 'nothing was sent');
  state.twSend = () => jsonResponse(200, { txHash: unsigned.hash, ledger: 1, code: 'STELLAR_TX_SUBMITTED_INDEXER_LAGGING' });
  const first = await submit(state, { body: { intentId: INTENT_ID, signedXdr: signed }, user: PAYER_USER });
  assert.equal(first.statusCode, 202);
  assert.equal((await submit(state, { body: { intentId: INTENT_ID, signedXdr: signed }, user: PAYER_USER })).statusCode, 409, 'single use');
  assert.equal(state.calls.filter(c => c.endsWith('/stellar/send-transaction')).length, 1);
});

test('evaluateIntent pure checks', () => {
  assert.equal(evaluateIntent(null, NOW).status, 404);
  assert.equal(evaluateIntent({ submitted_at: 'x', expires_at: '2099-01-01T00:00:00Z' }, NOW).status, 409);
  assert.equal(evaluateIntent({ expires_at: new Date(NOW).toISOString() }, NOW).status, 410);
  assert.equal(evaluateIntent({ expires_at: 'garbage' }, NOW).status, 410);
  assert.equal(evaluateIntent({ expires_at: new Date(NOW + 1).toISOString() }, NOW).ok, true);
});

test('TW reporting a different hash is refused and nothing is recorded', async () => {
  const { state, unsigned } = await preparedDeploy();
  state.twSend = () => jsonResponse(200, { txHash: 'e'.repeat(64), ledger: 1, code: 'STELLAR_TX_SUBMITTED' });
  const res = await submit(state, { body: { intentId: INTENT_ID, signedXdr: signXdr(unsigned, payer) }, user: PAYER_USER });
  assert.equal(res.statusCode, 502);
  assert.equal(state.events.length, 0);
});

test('sync: funded requires on-chain balance AND a Horizon-confirmed fund tx of the payer', async () => {
  const state = world({ row: fundedRow({ status: 'awaiting_funding' }), balance: 5, horizonOk: false });
  const fundTx = unsignedXdr(payer, 'fund');
  state.intents.push({ id: INTENT_ID, escrow_id: ESCROW_ID, user_id: PAYER_USER, action: 'fund', signer: payer.address, tx_hash: fundTx.hash, submitted_at: new Date(NOW).toISOString() });
  let res = await sync(state, { body: { escrowId: ESCROW_ID }, user: OTHER_USER });
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.status, 'awaiting_funding');
  state.horizonOk = true;
  state.rows[0].last_synced_at = null;
  res = await sync(state, { body: { escrowId: ESCROW_ID }, user: OTHER_USER });
  assert.equal(res.body.status, 'funded');
  assert.equal(res.body.changed, true);
  assert.deepEqual(Object.keys(res.body).sort(), ['changed', 'contractId', 'escrowId', 'payerAddress', 'status']);
  assert.equal(state.events.find(e => e.tx_hash === fundTx.hash).confirmed, true);
});

test('sync: throttled within the window, terminal states do not call TW', async () => {
  const state = world({ row: fundedRow({ last_synced_at: new Date(NOW - 1000).toISOString() }) });
  const res = await sync(state, { body: { escrowId: ESCROW_ID }, user: PAYER_USER });
  assert.equal(res.body.throttled, true);
  const done = world({ row: fundedRow({ status: 'released' }) });
  assert.equal((await sync(done, { body: { escrowId: ESCROW_ID }, user: PAYER_USER })).body.status, 'released');
  assert.ok([...state.calls, ...done.calls].every(c => !c.includes(TW)));
});

test('sync: changed roles on-chain mark the escrow as tampered; invalid transitions are not applied', async () => {
  let state = world({ row: fundedRow(), onchain: onchainEscrow({ roles: { ...onchainEscrow().roles, receiver: payer.address } }) });
  let res = await sync(state, { body: { escrowId: ESCROW_ID }, user: MERCHANT_USER });
  assert.equal(res.body.status, 'tampered');
  // chain says "not funded" while we are funded: going back is not an allowed transition
  state = world({ row: fundedRow(), balance: 0 });
  res = await sync(state, { body: { escrowId: ESCROW_ID }, user: MERCHANT_USER });
  assert.equal(res.body.status, 'funded');
  assert.equal(res.body.changed, false);
  assert.equal(state.rpc.length, 0, 'the RPC is not even called for a forbidden transition');
  // a disputed escrow cannot become released
  state = world({ row: fundedRow({ status: 'disputed' }), onchain: onchainEscrow({ released: true }) });
  res = await sync(state, { body: { escrowId: ESCROW_ID }, user: MERCHANT_USER });
  assert.equal(res.body.status, 'disputed');
});

test('sync of a draft ignores a deployed contract whose roles do not match', async () => {
  const state = world({ onchain: onchainEscrow({ roles: { ...onchainEscrow().roles, approvers: [merchant.address] } }) });
  state.intents.push({ id: INTENT_ID, escrow_id: ESCROW_ID, user_id: PAYER_USER, action: 'deploy', signer: payer.address,
    tx_hash: 'a'.repeat(64), predicted_contract_id: CONTRACT, submitted_at: new Date(NOW).toISOString() });
  const res = await sync(state, { body: { escrowId: ESCROW_ID }, user: PAYER_USER });
  assert.equal(res.body.status, 'draft');
  assert.equal(state.rows[0].contract_id, null);
});

test('upstream failures are reported generically', async () => {
  const state = world({ row: fundedRow() });
  state.onchain = null;
  const res = await sync(state, { body: { escrowId: ESCROW_ID }, user: MERCHANT_USER });
  assert.equal(res.statusCode, 422);
  assert.doesNotMatch(JSON.stringify(res.body), /secret upstream detail|ESCROW_NOT_FOUND/);
});
