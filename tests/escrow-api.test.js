// /api/escrow-* handlers with injected env/fetch/clock. Supabase, Trustless Work, Soroban RPC and Horizon are
// SIMULATED in memory; TW fixtures follow the v2 docs and the public contract source and were never checked against
// the real API (no key, no network).
import test from 'node:test';
import assert from 'node:assert/strict';
import { createEscrowActionHandler } from '../api/escrow-action.js';
import { createEscrowSubmitHandler, evaluateIntent, BURNED_SUFFIX } from '../api/escrow-submit.js';
import { createEscrowSyncHandler } from '../api/escrow-sync.js';
import { isTransitionAllowed } from '../api/_lib/escrow-rules.js';
import {
  ENV, MERCHANT_USER, PAYER_USER, OTHER_USER, ESCROW_ID, INTENT_ID, CONTRACT, NOW, AMOUNT, ISSUER, merchant, payer,
  stranger, platform, admin, resolver, escrowRow, fundedRow, onchainEscrow, buildTwTx, signXdr, jsonResponse, problem,
  sorobanBalance,
} from './escrow-fixtures.js';

const SUPA = 'https://valid-project.supabase.co';
const TW = 'https://beta.api.trustlesswork.com';
const HORIZON = 'https://horizon-testnet.stellar.org';
const SOROBAN = 'https://soroban-testnet.stellar.org';
const TOKENS = { ['Bearer merchant-token-' + 'x'.repeat(20)]: MERCHANT_USER, ['Bearer payer-token-' + 'x'.repeat(20)]: PAYER_USER, ['Bearer other-token-' + 'x'.repeat(20)]: OTHER_USER };
const tokenOf = user => Object.keys(TOKENS).find(key => TOKENS[key] === user);
const PATH_ACTION = { deploy: 'deploy', fund: 'fund', 'change-milestone-status': 'deliver', 'approve-and-release-milestones': 'approve_release', dispute: 'dispute' };

function world({ row = escrowRow(), verified = true, onchain = onchainEscrow(), balance = AMOUNT, horizonOk = true } = {}) {
  const state = {
    rows: row ? [{ ...row }] : [], verified, intents: [], events: [], rpc: [], calls: [], onchain, balance, horizonOk,
    rateAllowed: true, twSendCalls: 0,
    twBuild: (action, payload) => {
      const signer = payload.signer || payload.serviceProvider;
      const callArgs = { reason: payload.reason, evidence: payload.updates?.[0]?.newEvidence ?? null };
      const tx = buildTwTx(action, signer, { callArgs });
      state.lastUnsigned = tx;
      return jsonResponse(200, { unsignedXdr: tx.xdr, txHash: tx.hash, ...(action === 'deploy' ? { contractId: CONTRACT } : {}) });
    },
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
      if (u.pathname === '/stellar/send-transaction') { state.twSendCalls++; return state.twSend(JSON.parse(options.body)); }
      if (method === 'GET') return state.onchain ? jsonResponse(200, state.onchain) : jsonResponse(404, problem(404, 'ESCROW_NOT_FOUND'));
      state.lastPayload = JSON.parse(options.body);
      return state.twBuild(PATH_ACTION[u.pathname.split('/').pop()], state.lastPayload);
    }
    if (u.origin === SOROBAN) {
      assert.equal(JSON.parse(options.body).method, 'simulateTransaction');
      return jsonResponse(200, sorobanBalance(state.balance));
    }
    if (u.origin === HORIZON) return horizon(state, u);
    throw new Error('unexpected fetch ' + url);
  };
  return state;
}

function horizon(state, u) {
  const parts = u.pathname.split('/');
  const hash = parts[2];
  const intent = state.intents.find(i => i.tx_hash === hash);
  if (!state.horizonOk || !intent) return jsonResponse(404, {});
  if (parts[3] === 'operations') {
    return jsonResponse(200, { _embedded: { records: [{
      type: 'invoke_host_function', transaction_successful: true, source_account: intent.signer,
      asset_balance_changes: [{ type: 'transfer', from: intent.signer, to: CONTRACT, asset_type: 'credit_alphanum4',
        asset_code: 'USDC', asset_issuer: ISSUER, amount: state.horizonAmount || '5.0000000' }],
    }] } });
  }
  return jsonResponse(200, { hash, successful: true, source_account: intent.signer, operation_count: 1 });
}

function supabase(state, u, method, options) {
  const path = u.pathname;
  const q = key => u.searchParams.get(key);
  const eq = (field, value) => !q(field) || q(field) === 'eq.' + value;
  if (path === '/auth/v1/user') {
    const user = TOKENS[options.headers.Authorization];
    return user ? jsonResponse(200, { id: user }) : jsonResponse(401, {});
  }
  if (path === '/rest/v1/ayn_escrow_requests' && method === 'GET') return jsonResponse(200, state.rows.filter(r => eq('id', r.id)));
  if (path === '/rest/v1/ayn_escrow_requests' && method === 'PATCH') {
    const row = state.rows.find(r => eq('id', r.id));
    const cutoff = q('or').match(/lt\.([^)]+)\)/)[1];
    if (!row || (row.last_synced_at && row.last_synced_at >= cutoff)) return jsonResponse(200, []);
    row.last_synced_at = JSON.parse(options.body).last_synced_at;
    return jsonResponse(200, [{ id: row.id }]);
  }
  if (path === '/rest/v1/ayn_businesses') {
    const business = state.business;
    const matches = business && eq('user_id', business.owner) && eq('wallet_address', business.address)
      && q('verified_at') === 'not.is.null' && business.verified && q('select') === 'verified_at';
    return jsonResponse(200, matches ? [{ verified_at: '2026-12-20T01:00:00Z' }] : []);
  }
  if (path === '/rest/v1/ayn_wallets') return jsonResponse(200, state.verified ? [{ verified_at: '2026-12-01T00:00:00Z' }] : []);
  if (path === '/rest/v1/ayn_escrow_intents' && method === 'POST') {
    if (state.intentInsert) return state.intentInsert();
    state.intents.push({ ...JSON.parse(options.body), submitted_at: null });
    return jsonResponse(201, null);
  }
  if (path === '/rest/v1/ayn_escrow_intents' && method === 'GET') {
    const list = state.intents.filter(i => eq('id', i.id) && eq('user_id', i.user_id) && eq('escrow_id', i.escrow_id) &&
      eq('action', i.action) && (q('submitted_at') !== 'not.is.null' || i.submitted_at));
    return jsonResponse(200, list);
  }
  if (path === '/rest/v1/ayn_escrow_intents' && method === 'PATCH') {
    const intent = state.intents.find(i => eq('id', i.id) && eq('user_id', i.user_id));
    if (!intent || intent.submitted_at || intent.expires_at <= q('expires_at').slice(3)) return jsonResponse(200, []);
    intent.submitted_at = JSON.parse(options.body).submitted_at;
    return jsonResponse(200, [intent]);
  }
  if (path === '/rest/v1/ayn_escrow_events' && method === 'GET') {
    return jsonResponse(200, state.events.filter(e => eq('escrow_id', e.escrow_id) && e.action === 'fund' && e.confirmed));
  }
  if (path === '/rest/v1/ayn_escrow_events' && method === 'POST') {
    const event = JSON.parse(options.body);
    const existing = state.events.find(e => e.tx_hash === event.tx_hash);
    if (existing && event.confirmed) Object.assign(existing, event);
    else if (!existing) state.events.push(event);
    return jsonResponse(201, null);
  }
  if (path === '/rest/v1/rpc/ayn_escrow_take_rate') return jsonResponse(200, state.rateAllowed);
  if (path === '/rest/v1/rpc/ayn_escrow_apply_sync') {
    const args = JSON.parse(options.body);
    state.rpc.push(args);
    const row = state.rows.find(r => r.id === args.p_id && r.status === args.p_expected_status);
    if (!row || !isTransitionAllowed(args.p_expected_status, args.p_new_status)) return jsonResponse(200, false);
    const linking = !row.contract_id && args.p_contract_id;
    Object.assign(row, { status: args.p_new_status }, linking ? {
      contract_id: args.p_contract_id, payer_address: args.p_payer_address, payer_user_id: args.p_payer_user_id,
      platform_address: args.p_platform_address, admin_address: args.p_admin_address, resolver_address: args.p_resolver_address,
    } : {});
    return jsonResponse(200, true);
  }
  throw new Error('unexpected supabase ' + method + ' ' + path);
}

async function call(handler, state, { body, user, method = 'POST', origin = 'https://aynqora.vercel.app' } = {}) {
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
const twCalls = state => state.calls.filter(c => c.includes(TW));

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
  assert.deepEqual(twCalls(state), []);
});

test('deploy happy path: server-built payload, inspected XDR, intent stored with predicted contract', async () => {
  const state = world();
  const res = await action(state, { body: { escrowId: ESCROW_ID, action: 'deploy', signer: payer.address, roles: { receiver: 'G-attacker' }, amount: 1 }, user: PAYER_USER });
  assert.equal(res.statusCode, 201, JSON.stringify(res.body));
  assert.deepEqual(Object.keys(res.body).sort(), ['action', 'contractId', 'expiresAt', 'intentId', 'txHash', 'unsignedXdr']);
  assert.equal(res.body.contractId, CONTRACT);
  assert.equal(state.lastPayload.roles.receiver, merchant.address, 'client roles/amount are ignored');
  assert.equal(state.lastPayload.amount, 5);
  assert.equal(state.intents.length, 1);
  assert.equal(state.intents[0].predicted_contract_id, CONTRACT);
  assert.equal(state.intents[0].tx_body_len, state.lastUnsigned.body.length);
  assert.equal(Date.parse(state.intents[0].expires_at) - NOW, 10 * 60 * 1000);
});

test('hostile TW transaction is never stored nor handed to the wallet', async () => {
  const state = world({ row: fundedRow({ status: 'awaiting_funding' }) });
  state.twBuild = (act, payload) => {
    const tx = buildTwTx('fund', payload.signer, { callArgs: { amount: AMOUNT * 10n } });
    return jsonResponse(200, { unsignedXdr: tx.xdr, txHash: tx.hash });
  };
  const warnings = [];
  const original = console.warn;
  console.warn = line => warnings.push(line);
  try {
    const res = await action(state, { body: { escrowId: ESCROW_ID, action: 'fund', signer: payer.address }, user: PAYER_USER });
    assert.equal(res.statusCode, 502);
    assert.equal(res.body.unsignedXdr, undefined);
  } finally {
    console.warn = original;
  }
  assert.equal(state.intents.length, 0);
  const log = JSON.parse(warnings[0]);
  assert.deepEqual(log, { scope: 'escrow_security', event: 'unexpected_xdr', escrowId: ESCROW_ID, action: 'fund', reason: 'bad_args' });
});

test('wrong role, unverified merchant on deploy and invalid state are refused before TW', async () => {
  let state = world();
  assert.equal((await action(state, { body: { escrowId: ESCROW_ID, action: 'deploy', signer: payer.address }, user: MERCHANT_USER })).statusCode, 403);
  state = world({ row: fundedRow({ status: 'awaiting_funding' }) });
  assert.equal((await action(state, { body: { escrowId: ESCROW_ID, action: 'fund', signer: payer.address }, user: OTHER_USER })).statusCode, 403);
  state = world({ row: fundedRow() });
  assert.equal((await action(state, { body: { escrowId: ESCROW_ID, action: 'deliver', signer: payer.address }, user: PAYER_USER })).statusCode, 403);
  assert.equal((await action(state, { body: { escrowId: ESCROW_ID, action: 'fund', signer: payer.address }, user: PAYER_USER })).statusCode, 409);
  state = world({ verified: false });
  assert.equal((await action(state, { body: { escrowId: ESCROW_ID, action: 'deploy', signer: payer.address }, user: PAYER_USER })).statusCode, 409);
  state = world({ row: escrowRow({ expected_payer_address: payer.address }) });
  assert.equal((await action(state, { body: { escrowId: ESCROW_ID, action: 'deploy', signer: stranger.address }, user: OTHER_USER })).statusCode, 403);
  state = world({ row: null });
  assert.equal((await action(state, { body: { escrowId: ESCROW_ID, action: 'deploy', signer: payer.address }, user: PAYER_USER })).statusCode, 404);
  assert.deepEqual(twCalls(state), []);
});

test('intent limits are checked in the database BEFORE calling TW; trigger limit still maps to 429', async () => {
  const state = world();
  for (let i = 0; i < 5; i++) state.intents.push({ id: 'i' + i, escrow_id: ESCROW_ID, user_id: PAYER_USER, action: 'deploy', created_at: new Date(NOW).toISOString() });
  const res = await action(state, { body: { escrowId: ESCROW_ID, action: 'deploy', signer: payer.address }, user: PAYER_USER });
  assert.equal(res.statusCode, 429);
  assert.deepEqual(twCalls(state), []);
  const raced = world();
  raced.intentInsert = () => jsonResponse(400, { message: 'ayn_escrow_rate_limited' });
  assert.equal((await action(raced, { body: { escrowId: ESCROW_ID, action: 'deploy', signer: payer.address }, user: PAYER_USER })).statusCode, 429);
});

test('H2: tampered contract is detected before building a transaction (409, tampered recorded)', async () => {
  const state = world({ row: fundedRow(), onchain: onchainEscrow({ roles: { ...onchainEscrow().roles, receiver: stranger.address } }) });
  const original = console.warn;
  console.warn = () => {};
  try {
    const res = await action(state, { body: { escrowId: ESCROW_ID, action: 'approve_release', signer: payer.address }, user: PAYER_USER });
    assert.equal(res.statusCode, 409);
  } finally { console.warn = original; }
  assert.equal(state.rows[0].status, 'tampered');
  assert.equal(state.rpc[0].p_new_status, 'tampered');
  assert.ok(!state.calls.some(c => c.endsWith('/approve-and-release-milestones')));
});

test('H2: config drift blocks actions without marking tampered', async () => {
  const state = world({ row: fundedRow({ admin_address: stranger.address }) });
  const res = await action(state, { body: { escrowId: ESCROW_ID, action: 'approve_release', signer: payer.address }, user: PAYER_USER });
  assert.equal(res.statusCode, 409);
  assert.equal(state.rows[0].status, 'funded');
});

async function prepared(act = 'deploy', row = escrowRow(), user = PAYER_USER, signer = payer.address, extra = {}) {
  const state = world({ row });
  const res = await action(state, { body: { escrowId: ESCROW_ID, action: act, signer, ...extra }, user });
  assert.equal(res.statusCode, 201, JSON.stringify(res.body));
  state.intents[0].id = INTENT_ID;
  return { state, unsigned: state.lastUnsigned };
}

test('submit + sync happy path links the contract, binds the payer and stores the roles used', async () => {
  const { state, unsigned } = await prepared();
  state.twSend = () => jsonResponse(200, { txHash: unsigned.hash, ledger: 77, contractId: CONTRACT, escrow: {} });
  const res = await submit(state, { body: { intentId: INTENT_ID, signedXdr: signXdr(unsigned, payer) }, user: PAYER_USER });
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));
  assert.deepEqual(Object.keys(res.body).sort(), ['escrowStatus', 'ledger', 'status', 'txHash']);
  assert.equal(res.body.escrowStatus, 'awaiting_funding');
  const row = state.rows[0];
  assert.deepEqual([row.contract_id, row.payer_address, row.payer_user_id], [CONTRACT, payer.address, PAYER_USER]);
  assert.deepEqual([row.platform_address, row.admin_address, row.resolver_address], [platform.address, admin.address, resolver.address]);
});

test('submit rejects reused, expired, foreign, unsigned or hash-mismatched intents', async () => {
  const { state, unsigned } = await prepared();
  const signed = signXdr(unsigned, payer);
  assert.equal((await submit(state, { body: { intentId: INTENT_ID, signedXdr: signed }, user: OTHER_USER })).statusCode, 404);
  const tampered = Buffer.from(unsigned.body); tampered[tampered.length - 2] ^= 1;
  const original = console.warn;
  const warnings = [];
  console.warn = line => warnings.push(JSON.parse(line).event);
  try {
    const mismatch = await submit(state, { body: { intentId: INTENT_ID, signedXdr: signXdr(unsigned, payer, { bodyOverride: tampered }) }, user: PAYER_USER });
    assert.equal(mismatch.statusCode, 400);
    assert.match(mismatch.body.message, /no coincide/);
    assert.equal((await submit(state, { body: { intentId: INTENT_ID, signedXdr: signXdr(unsigned, merchant) }, user: PAYER_USER })).statusCode, 400);
  } finally { console.warn = original; }
  assert.deepEqual(warnings, ['hash_mismatch', 'missing_signer_signature']);
  assert.equal((await submit(state, { body: { intentId: INTENT_ID, signedXdr: unsigned.xdr }, user: PAYER_USER })).statusCode, 400);
  assert.equal((await submit(state, { body: { intentId: INTENT_ID, signedXdr: signed }, user: PAYER_USER }, NOW + 11 * 60 * 1000)).statusCode, 410);
  assert.equal(state.twSendCalls, 0, 'nothing was sent');
  state.twSend = () => jsonResponse(200, { txHash: unsigned.hash, ledger: 1, code: 'STELLAR_TX_SUBMITTED_INDEXER_LAGGING' });
  assert.equal((await submit(state, { body: { intentId: INTENT_ID, signedXdr: signed }, user: PAYER_USER })).statusCode, 202);
  assert.equal((await submit(state, { body: { intentId: INTENT_ID, signedXdr: signed }, user: PAYER_USER })).statusCode, 409, 'single use');
  assert.equal(state.twSendCalls, 1);
});

test('H2 at submit: a contract tampered after the intent was built blocks the send', async () => {
  const { state, unsigned } = await prepared('approve_release', fundedRow());
  state.onchain = onchainEscrow({ roles: { ...onchainEscrow().roles, admin: stranger.address } });
  const original = console.warn;
  console.warn = () => {};
  try {
    const res = await submit(state, { body: { intentId: INTENT_ID, signedXdr: signXdr(unsigned, payer) }, user: PAYER_USER });
    assert.equal(res.statusCode, 409);
  } finally { console.warn = original; }
  assert.equal(state.twSendCalls, 0);
  assert.equal(state.intents[0].submitted_at, null, 'intent not consumed');
  assert.equal(state.rows[0].status, 'tampered');
});

test('a TW failure after consuming the intent tells the user it was burned', async () => {
  const { state, unsigned } = await prepared();
  state.twSend = () => jsonResponse(500, problem(500, 'INTERNAL'));
  const res = await submit(state, { body: { intentId: INTENT_ID, signedXdr: signXdr(unsigned, payer) }, user: PAYER_USER });
  assert.equal(res.statusCode, 502);
  assert.ok(res.body.message.endsWith(BURNED_SUFFIX));
});

test('evaluateIntent pure checks', () => {
  assert.equal(evaluateIntent(null, NOW).status, 404);
  assert.equal(evaluateIntent({ submitted_at: 'x', expires_at: '2099-01-01T00:00:00Z' }, NOW).status, 409);
  assert.equal(evaluateIntent({ expires_at: new Date(NOW).toISOString() }, NOW).status, 410);
  assert.equal(evaluateIntent({ expires_at: 'garbage' }, NOW).status, 410);
  assert.equal(evaluateIntent({ expires_at: new Date(NOW + 1).toISOString() }, NOW).ok, true);
});

test('TW reporting a different hash is refused and nothing is recorded', async () => {
  const { state, unsigned } = await prepared();
  state.twSend = () => jsonResponse(200, { txHash: 'e'.repeat(64), ledger: 1, code: 'STELLAR_TX_SUBMITTED' });
  const original = console.warn;
  console.warn = () => {};
  try {
    const res = await submit(state, { body: { intentId: INTENT_ID, signedXdr: signXdr(unsigned, payer) }, user: PAYER_USER });
    assert.equal(res.statusCode, 502);
  } finally { console.warn = original; }
  assert.equal(state.events.length, 0);
});

function fundState(opts = {}) {
  const state = world({ row: fundedRow({ status: 'awaiting_funding' }), ...opts });
  state.intents.push({ id: INTENT_ID, escrow_id: ESCROW_ID, user_id: PAYER_USER, action: 'fund', signer: payer.address,
    tx_hash: 'c'.repeat(64), submitted_at: new Date(NOW).toISOString() });
  return state;
}

test('sync: funded needs Soroban balance AND a Horizon fund operation (payer -> contract, exact amount)', async () => {
  let state = fundState({ horizonOk: false });
  assert.equal((await sync(state, { body: { escrowId: ESCROW_ID }, user: PAYER_USER })).body.status, 'awaiting_funding');
  state = fundState();
  state.horizonAmount = '4.9999999';
  assert.equal((await sync(state, { body: { escrowId: ESCROW_ID }, user: PAYER_USER })).body.status, 'awaiting_funding');
  state = fundState({ balance: AMOUNT - 1n });
  assert.equal((await sync(state, { body: { escrowId: ESCROW_ID }, user: PAYER_USER })).body.status, 'awaiting_funding');
  state = fundState();
  const res = await sync(state, { body: { escrowId: ESCROW_ID }, user: MERCHANT_USER });
  assert.equal(res.body.status, 'funded');
  assert.equal(res.body.changed, true);
  assert.deepEqual(Object.keys(res.body).sort(), ['changed', 'contractId', 'escrowId', 'payerAddress', 'status']);
  assert.equal(state.events.find(e => e.tx_hash === 'c'.repeat(64)).confirmed, true);
  assert.ok(state.calls.some(c => c.startsWith('POST https://soroban-testnet.stellar.org')));
  assert.ok(!state.calls.some(c => c.includes('escrow-balances')), 'balance no longer comes from TW');
});

test('sync: only the parties (or a would-be payer of a draft) may sync; per-user limit gives 429', async () => {
  let state = world({ row: fundedRow() });
  assert.equal((await sync(state, { body: { escrowId: ESCROW_ID }, user: OTHER_USER })).statusCode, 403);
  state = world();
  assert.equal((await sync(state, { body: { escrowId: ESCROW_ID }, user: OTHER_USER })).statusCode, 403);
  state.intents.push({ id: INTENT_ID, escrow_id: ESCROW_ID, user_id: OTHER_USER, action: 'deploy', signer: stranger.address,
    tx_hash: 'd'.repeat(64), predicted_contract_id: CONTRACT, submitted_at: null });
  assert.equal((await sync(state, { body: { escrowId: ESCROW_ID }, user: OTHER_USER })).statusCode, 200);
  state = world({ row: fundedRow() });
  state.rateAllowed = false;
  assert.equal((await sync(state, { body: { escrowId: ESCROW_ID }, user: MERCHANT_USER })).statusCode, 429);
  assert.deepEqual(twCalls(state), []);
});

test('sync: throttled within the window, terminal states do not call TW', async () => {
  const state = world({ row: fundedRow({ last_synced_at: new Date(NOW - 1000).toISOString() }) });
  assert.equal((await sync(state, { body: { escrowId: ESCROW_ID }, user: PAYER_USER })).body.throttled, true);
  const done = world({ row: fundedRow({ status: 'released' }) });
  assert.equal((await sync(done, { body: { escrowId: ESCROW_ID }, user: PAYER_USER })).body.status, 'released');
  assert.deepEqual([...twCalls(state), ...twCalls(done)], []);
});

test('sync: changed roles mark tampered; backwards or disputed->released transitions are not applied', async () => {
  const original = console.warn;
  console.warn = () => {};
  try {
    let state = world({ row: fundedRow(), onchain: onchainEscrow({ roles: { ...onchainEscrow().roles, receiver: payer.address } }) });
    assert.equal((await sync(state, { body: { escrowId: ESCROW_ID }, user: MERCHANT_USER })).body.status, 'tampered');
    state = world({ row: fundedRow(), balance: 0n });
    const res = await sync(state, { body: { escrowId: ESCROW_ID }, user: MERCHANT_USER });
    assert.equal(res.body.status, 'funded');
    assert.equal(res.body.changed, false);
    assert.equal(state.rpc.length, 0);
    state = world({ row: fundedRow({ status: 'disputed' }), onchain: onchainEscrow({ released: true }) });
    assert.equal((await sync(state, { body: { escrowId: ESCROW_ID }, user: MERCHANT_USER })).body.status, 'disputed');
  } finally { console.warn = original; }
});

test('sync of a draft walks every submitted deploy and only links a valid one from the expected payer', async () => {
  const state = world({ row: escrowRow({ expected_payer_address: payer.address }) });
  const deploy = (id, signer, user, hash) => ({ id, escrow_id: ESCROW_ID, user_id: user, action: 'deploy', signer,
    tx_hash: hash, predicted_contract_id: CONTRACT, submitted_at: new Date(NOW).toISOString() });
  for (let i = 0; i < 4; i++) state.intents.push(deploy('s' + i, stranger.address, OTHER_USER, String(i).repeat(64)));
  state.intents.push(deploy(INTENT_ID, payer.address, PAYER_USER, 'a'.repeat(64)));
  const res = await sync(state, { body: { escrowId: ESCROW_ID }, user: MERCHANT_USER });
  assert.equal(res.body.status, 'awaiting_funding');
  assert.equal(state.rows[0].payer_address, payer.address, 'the 5th intent was reached (no limit 3)');
});

test('upstream failures are reported generically', async () => {
  const state = world({ row: fundedRow() });
  state.onchain = null;
  const res = await sync(state, { body: { escrowId: ESCROW_ID }, user: MERCHANT_USER });
  assert.equal(res.statusCode, 422);
  assert.doesNotMatch(JSON.stringify(res.body), /secret upstream detail|ESCROW_NOT_FOUND/);
});

test('a verified Business wallet can deploy without a personal wallet link', async () => {
  const state = world({ verified: false });
  state.business = { owner: MERCHANT_USER, address: merchant.address, verified: true };
  const res = await action(state, { body: { escrowId: ESCROW_ID, action: 'deploy', signer: payer.address }, user: PAYER_USER });
  assert.equal(res.statusCode, 201);
  assert.equal(state.lastPayload.roles.receiver, merchant.address);
});

test('Business proof must match the merchant owner and exact verified address', async () => {
  for (const change of [{owner: OTHER_USER}, {address: payer.address}, {verified: false}]) {
    const state = world({ verified: false });
    state.business = { owner: MERCHANT_USER, address: merchant.address, verified: true, ...change };
    const res = await action(state, { body: { escrowId: ESCROW_ID, action: 'deploy', signer: payer.address }, user: PAYER_USER });
    assert.equal(res.statusCode, 409);
    assert.equal(state.intents.length, 0);
  }
});
