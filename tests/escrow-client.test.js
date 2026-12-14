import test from 'node:test';
import assert from 'node:assert/strict';
import { resolvePage } from '../src/routes.js';
import { signServerBuiltTransaction } from '../src/wallet.js';
import {
  EscrowFlowError, classifyEscrowError, runEscrowAction, runFundFlow, waitForEscrowStatus, probeEscrowAvailability,
  loadPublicEscrow, payerReadiness, rememberReturnHash, takeReturnHash, escrowLinkFor, viewerRole, fundSteps,
} from '../src/escrow.js';
import { callEscrowApi, createDataService, ESCROW_TIMEOUTS_MS, SUBMIT_TIMEOUT_MESSAGE } from '../src/data.js';
import { i18n } from '../src/locale.js';
import { PASS_PHRASE, USDC_TESTNET_ISSUER } from '../src/utils.js';

const SIGNER = `G${'A'.repeat(55)}`;
const OTHER = `G${'B'.repeat(55)}`;
const ESCROW_ID = '3f2b8c1e-5d4a-4e7b-9a10-0c6d2e8f1a77';
const INTENT_ID = '55555555-5555-4555-8555-555555555555';
const HASH = 'a'.repeat(64);
const noSleep = async () => {};

// ---------------------------------------------------------------- routes

test('resolvePage maps #/escrow/<uuid> to the public escrow page without requiring a session', () => {
  assert.deepEqual(resolvePage(`#/escrow/${ESCROW_ID}`, false, 'anonymous'), { page: 'escrow', requested: null, escrowId: ESCROW_ID });
  assert.equal(resolvePage(`#/escrow/${ESCROW_ID}`, false, 'checking').page, 'escrow');
  assert.equal(resolvePage(`#/escrow/${ESCROW_ID}`, true, 'authenticated').page, 'escrow');
});

test('resolvePage normalizes the escrow id and flags malformed ids as invalid', () => {
  assert.equal(resolvePage(`#/escrow/${ESCROW_ID.toUpperCase()}`).escrowId, ESCROW_ID);
  assert.equal(resolvePage(`#/escrow/${ESCROW_ID}/`).escrowId, ESCROW_ID);
  assert.equal(resolvePage(`#/escrow/${ESCROW_ID}?x=1`).escrowId, ESCROW_ID);
  for (const bad of ['', 'abc', `${ESCROW_ID}x`, `${ESCROW_ID}/extra`, '../app/wallet', ESCROW_ID.slice(1)]) {
    const resolved = resolvePage(`#/escrow/${bad}`);
    assert.equal(resolved.page, 'escrow', bad);
    assert.equal(resolved.escrowId, null, bad);
  }
  assert.equal(resolvePage('#/escrow').page, 'landing');
  assert.equal(resolvePage('#/escrows').page, 'landing');
});

test('other routes are unchanged by the escrow route', () => {
  assert.equal(resolvePage(`#/pay/${ESCROW_ID}`).page, 'pay');
  assert.equal(resolvePage('#/app/requests', false, 'anonymous').page, 'login');
  assert.equal(resolvePage('#/explore/requests').guest, true);
});

// ---------------------------------------------------------------- wallet signing

function walletHarness({
  expectedHash = HASH, unsignedHash = HASH, signedHash = HASH, walletAddress = SIGNER, network = 'TESTNET', source = SIGNER,
  signResponse, signatures,
} = {}) {
  const parse = new Map();
  const tx = (hash, extra = {}) => ({ hash: () => Buffer.from(hash, 'hex'), source, ...extra });
  parse.set('unsigned-xdr', tx(unsignedHash));
  parse.set('signed-xdr', tx(signedHash, signatures ? { signatures } : {}));
  const sdk = {
    StrKey: { isValidEd25519PublicKey: () => true }, Networks: { TESTNET: PASS_PHRASE },
    TransactionBuilder: { fromXDR: (xdr, passphrase) => { assert.equal(passphrase, PASS_PHRASE); if (!parse.has(xdr)) throw new Error('bad xdr'); return parse.get(xdr); } },
  };
  const signCalls = [];
  const api = {
    isConnected: async () => ({ isConnected: true }), requestAccess: async () => ({ address: walletAddress }),
    getNetworkDetails: async () => ({ network, networkPassphrase: network === 'TESTNET' ? PASS_PHRASE : 'Public Global Stellar Network ; September 2015' }),
    signTransaction: async (xdr, opts) => { signCalls.push({ xdr, opts }); return signResponse || { signedTxXdr: 'signed-xdr' }; },
  };
  return { sdk, api, signCalls, params: { xdr: 'unsigned-xdr', expectedHash, signer: SIGNER } };
}
const signWith = (h, over = {}) => signServerBuiltTransaction({ ...h.params, ...over }, { sdk: h.sdk, api: h.api });

test('signServerBuiltTransaction signs the announced transaction in Testnet with the signer account', async () => {
  const h = walletHarness();
  assert.equal(await signWith(h), 'signed-xdr');
  assert.deepEqual(h.signCalls, [{ xdr: 'unsigned-xdr', opts: { networkPassphrase: PASS_PHRASE, address: SIGNER } }]);
});

test('a transaction whose hash is not the announced one is refused before the wallet is asked', async () => {
  const h = walletHarness({ unsignedHash: 'b'.repeat(64) });
  await assert.rejects(() => signWith(h), error => error.code === 'xdr_mismatch');
  assert.equal(h.signCalls.length, 0);
});

test('a wallet that returns a different transaction is refused', async () => {
  const h = walletHarness({ signedHash: 'c'.repeat(64) });
  await assert.rejects(() => signWith(h), error => error.code === 'xdr_mismatch' && /diferente a la revisada/.test(error.message));
});

test('the wallet account must be the signer and the network Testnet', async () => {
  const wrongAccount = walletHarness({ walletAddress: OTHER });
  await assert.rejects(() => signWith(wrongAccount), error => error.code === 'signer_mismatch');
  assert.equal(wrongAccount.signCalls.length, 0);
  const mainnet = walletHarness({ network: 'PUBLIC' });
  await assert.rejects(() => signWith(mainnet), /Testnet/);
  assert.equal(mainnet.signCalls.length, 0);
});

test('a transaction built for another source account is refused', async () => {
  const h = walletHarness({ source: OTHER });
  await assert.rejects(() => signWith(h), error => error.code === 'xdr_mismatch');
  assert.equal(h.signCalls.length, 0);
});

test('rejected, empty or unsigned wallet responses are errors', async () => {
  await assert.rejects(() => signWith(walletHarness({ signResponse: { error: { message: 'User declined' } } })), error => error.code === 'signature_rejected');
  await assert.rejects(() => signWith(walletHarness({ signResponse: {} })), error => error.code === 'signature_rejected');
  await assert.rejects(() => signWith(walletHarness({ signatures: [] })), error => error.code === 'signer_mismatch');
});

test('malformed input never reaches the wallet', async () => {
  const h = walletHarness();
  for (const bad of [{ xdr: '' }, { expectedHash: 'xyz' }, { expectedHash: undefined }]) {
    await assert.rejects(() => signWith(h, bad), error => error.code === 'bad_input');
  }
  assert.equal(h.signCalls.length, 0);
});

// ---------------------------------------------------------------- the whole flow

function flowHarness({ requestResult, submitResult, syncStatuses = [], signXdr } = {}) {
  const calls = [];
  const syncs = [...syncStatuses];
  const api = {
    requestEscrowAction: async (token, body) => { calls.push(['request', token, body]); return requestResult === undefined ? { intentId: INTENT_ID, unsignedXdr: 'unsigned-xdr', txHash: HASH, action: body.action } : typeof requestResult === 'function' ? requestResult() : requestResult; },
    submitEscrowIntent: async (token, body) => { calls.push(['submit', token, body]); return typeof submitResult === 'function' ? submitResult() : (submitResult || { status: 'submitted', txHash: HASH, escrowStatus: 'awaiting_funding' }); },
    syncEscrow: async (token, id) => {
      calls.push(['sync', token, id]);
      const next = syncs.length > 1 ? syncs.shift() : syncs[0];
      if (next instanceof Error) throw next;
      return { escrowId: id, status: next };
    },
  };
  const signed = [];
  return {
    calls, signed,
    deps: {
      api, getToken: async () => 'tok', escrowId: ESCROW_ID, signer: SIGNER, sleep: noSleep,
      signXdr: signXdr || (async params => { signed.push(params); return 'signed-xdr'; }),
    },
  };
}

test('runEscrowAction asks the server, signs the announced hash, submits and reports the new state', async () => {
  const h = flowHarness({ submitResult: { status: 'submitted', txHash: HASH, escrowStatus: 'awaiting_funding' } });
  const stages = [];
  const result = await runEscrowAction({ ...h.deps, action: 'deploy', status: 'draft', onStage: s => stages.push(s) });
  assert.deepEqual(h.calls.map(c => c[0]), ['request', 'submit']);
  assert.deepEqual(h.calls[0][2], { escrowId: ESCROW_ID, action: 'deploy', signer: SIGNER, reason: undefined, evidence: undefined });
  assert.deepEqual(h.signed, [{ xdr: 'unsigned-xdr', expectedHash: HASH, signer: SIGNER }]);
  assert.deepEqual(h.calls[1][2], { intentId: INTENT_ID, signedXdr: 'signed-xdr' });
  assert.deepEqual(stages, ['requesting', 'signing', 'submitting', 'confirming']);
  assert.deepEqual(result, { txHash: HASH, status: 'awaiting_funding', settled: true });
});

test('a signature whose hash differs is rejected BEFORE anything is submitted', async () => {
  const mismatch = Object.assign(new Error('La billetera devolvió una transacción diferente a la revisada.'), { code: 'xdr_mismatch' });
  const h = flowHarness({ signXdr: async () => { throw mismatch; } });
  await assert.rejects(() => runEscrowAction({ ...h.deps, action: 'fund' }), error => error instanceof EscrowFlowError && error.kind === 'tampered_tx');
  assert.deepEqual(h.calls.map(c => c[0]), ['request']);
});

test('a server reply that is not a well-formed intent is never signed', async () => {
  for (const bad of [null, {}, { intentId: 'nope', unsignedXdr: 'x', txHash: HASH }, { intentId: INTENT_ID, unsignedXdr: 'x', txHash: 'short' }, { intentId: INTENT_ID, unsignedXdr: '', txHash: HASH }]) {
    const h = flowHarness({ requestResult: bad });
    await assert.rejects(() => runEscrowAction({ ...h.deps, action: 'fund' }), error => error.kind === 'unexpected_tx');
    assert.equal(h.signed.length, 0);
    assert.deepEqual(h.calls.map(c => c[0]), ['request']);
  }
});

test('the server reporting another transaction hash after submit is an error', async () => {
  const h = flowHarness({ submitResult: { status: 'submitted', txHash: 'd'.repeat(64), escrowStatus: 'funded' } });
  await assert.rejects(() => runEscrowAction({ ...h.deps, action: 'fund' }), error => error.kind === 'tampered_tx');
});

test('a cancelled signature is reported as such and nothing is submitted', async () => {
  const h = flowHarness({ signXdr: async () => { throw Object.assign(new Error('La firma fue rechazada.'), { code: 'signature_rejected' }); } });
  await assert.rejects(() => runEscrowAction({ ...h.deps, action: 'fund' }), error => error.kind === 'rejected' && /No se movió ningún dinero/.test(error.message));
  assert.ok(!h.calls.some(c => c[0] === 'submit'));
});

test('an empty signature result is refused', async () => {
  const h = flowHarness({ signXdr: async () => '' });
  await assert.rejects(() => runEscrowAction({ ...h.deps, action: 'fund' }), error => error.kind === 'rejected');
  assert.ok(!h.calls.some(c => c[0] === 'submit'));
});

test('the request body only carries a reason for disputes and evidence for deliveries', async () => {
  const h = flowHarness({ submitResult: { txHash: HASH, escrowStatus: 'disputed' } });
  await runEscrowAction({ ...h.deps, action: 'dispute', reason: 'No llegó' });
  assert.equal(h.calls[0][2].reason, 'No llegó');
});

// ---------------------------------------------------------------- errors by code

const apiError = (status, message = 'x', code = '') => Object.assign(new Error(message), { status, code });

test('classifyEscrowError maps server and wallet failures to clear kinds', () => {
  const cases = [
    [apiError(503, 'El cobro con garantia (escrow) no esta disponible en este momento.', 'escrow_disabled'), 'disabled'],
    [apiError(429, 'Demasiados intentos. Espera unos minutos.'), 'rate_limited'],
    [apiError(401), 'session'],
    [apiError(403, 'Solo el pagador de este cobro puede hacer esta accion.'), 'forbidden'],
    [apiError(404), 'not_found'],
    [apiError(410, 'La operacion expiro. Vuelve a empezar.'), 'intent_expired'],
    [apiError(409, 'Esta accion no esta disponible en el estado actual del cobro.'), 'conflict'],
    [apiError(409, 'Esta operacion ya fue enviada.'), 'conflict'],
    [apiError(400, 'La transaccion firmada no coincide con la revisada. No se envio.'), 'tampered_tx'],
    [apiError(502, 'El servicio de garantia devolvio una transaccion inesperada. No la firmes.'), 'unexpected_tx'],
    [apiError(502, 'No se pudo conectar con el servicio de cuentas. Intenta nuevamente.'), 'unavailable'],
    [apiError(503, 'Servicio no disponible'), 'unavailable'],
    [new Error('No se pudo conectar con el servidor. Intenta nuevamente.'), 'network'],
    [Object.assign(new Error('x'), { code: 'signer_mismatch' }), 'wallet_mismatch'],
    [Object.assign(new Error('x'), { code: 'signature_rejected' }), 'rejected'],
    [new Error('User closed the modal'), 'rejected'],
    [new Error('algo raro'), 'unknown'],
  ];
  for (const [error, kind] of cases) assert.equal(classifyEscrowError(error).kind, kind, `${error.status} ${error.message}`);
  assert.match(classifyEscrowError(apiError(429)).message, /Demasiados intentos/);
  assert.match(classifyEscrowError(apiError(503, '', 'escrow_disabled')).message, /no está disponible/);
  assert.match(classifyEscrowError(apiError(403)).message, /no puede hacer esta acción/);
  assert.match(classifyEscrowError(apiError(410)).message, /expiró/);
});

test('API errors surface as EscrowFlowError with the same kind through the whole flow', async () => {
  for (const [status, code, kind] of [[503, 'escrow_disabled', 'disabled'], [429, '', 'rate_limited'], [403, '', 'forbidden'], [410, '', 'intent_expired']]) {
    const h = flowHarness({ requestResult: () => { throw apiError(status, 'x', code); } });
    await assert.rejects(() => runEscrowAction({ ...h.deps, action: 'fund' }), error => error instanceof EscrowFlowError && error.kind === kind);
    assert.equal(h.signed.length, 0);
  }
  const submitFails = flowHarness({ submitResult: () => { throw apiError(410, 'La operacion expiro.'); } });
  await assert.rejects(() => runEscrowAction({ ...submitFails.deps, action: 'fund' }), error => error.kind === 'intent_expired');
});

test('callEscrowApi keeps status and code from the server body', async () => {
  const fetcher = async () => ({ ok: false, status: 503, json: async () => ({ message: 'off', code: 'escrow_disabled' }) });
  await assert.rejects(() => callEscrowApi('/api/escrow-sync', 'tok', { escrowId: ESCROW_ID }, fetcher), error => error.status === 503 && error.code === 'escrow_disabled');
});

// ---------------------------------------------------------------- timeouts per route

test('each escrow route has its own client timeout, with escrow-submit above 55 s and under its 60 s function limit', async () => {
  const seen = [];
  const original = AbortSignal.timeout;
  AbortSignal.timeout = ms => { seen.push(ms); return original.call(AbortSignal, ms); };
  try {
    const fetcher = async () => ({ ok: true, status: 200, json: async () => ({}) });
    for (const path of ['/api/escrow-action', '/api/escrow-submit', '/api/escrow-sync']) await callEscrowApi(path, 'tok', {}, fetcher);
  } finally { AbortSignal.timeout = original; }
  assert.deepEqual(seen, [ESCROW_TIMEOUTS_MS['/api/escrow-action'], ESCROW_TIMEOUTS_MS['/api/escrow-submit'], ESCROW_TIMEOUTS_MS['/api/escrow-sync']]);
  assert.ok(ESCROW_TIMEOUTS_MS['/api/escrow-submit'] >= 55000 && ESCROW_TIMEOUTS_MS['/api/escrow-submit'] < 60000);
  assert.ok(ESCROW_TIMEOUTS_MS['/api/escrow-action'] > 20000 && ESCROW_TIMEOUTS_MS['/api/escrow-action'] < 30000);
  assert.ok(ESCROW_TIMEOUTS_MS['/api/escrow-sync'] > 20000 && ESCROW_TIMEOUTS_MS['/api/escrow-sync'] < 30000);
});

const timeoutFetcher = name => async () => { throw Object.assign(new Error('The operation timed out'), { name }); };

test('a submit that times out is "sent, checking" (not a network error) and a plain failure stays a network error', async () => {
  for (const name of ['TimeoutError', 'AbortError']) {
    const error = await callEscrowApi('/api/escrow-submit', 'tok', {}, timeoutFetcher(name)).catch(e => e);
    assert.equal(error.code, 'submit_timeout');
    assert.equal(error.message, SUBMIT_TIMEOUT_MESSAGE);
    assert.equal(classifyEscrowError(error).kind, 'submit_pending');
    assert.notEqual(classifyEscrowError(error).kind, 'network');
  }
  const other = await callEscrowApi('/api/escrow-sync', 'tok', {}, timeoutFetcher('TimeoutError')).catch(e => e);
  assert.equal(other.code, 'escrow_timeout');
  assert.match(other.message, /tardó demasiado/);
  const offline = await callEscrowApi('/api/escrow-submit', 'tok', {}, async () => { throw new TypeError('Failed to fetch'); }).catch(e => e);
  assert.match(offline.message, /No se pudo conectar/);
  assert.equal(classifyEscrowError(offline).kind, 'network');
});

test('the submit timeout message is translated in every language', () => {
  for (const locale of ['en', 'pt', 'fr']) assert.notEqual(i18n(SUBMIT_TIMEOUT_MESSAGE, locale), SUBMIT_TIMEOUT_MESSAGE, locale);
});

test('after a submit timeout the flow keeps checking the state instead of failing', async () => {
  const timeout = () => { throw Object.assign(new Error(SUBMIT_TIMEOUT_MESSAGE), { code: 'submit_timeout' }); };
  const h = flowHarness({ submitResult: timeout, syncStatuses: ['awaiting_funding', 'awaiting_funding', 'funded'] });
  const stages = [];
  const result = await runEscrowAction({ ...h.deps, action: 'fund', status: 'awaiting_funding', onStage: s => stages.push(s) });
  assert.deepEqual(result, { txHash: HASH, status: 'funded', settled: true });
  assert.ok(stages.includes('confirming'));

  const never = flowHarness({ submitResult: timeout, syncStatuses: ['awaiting_funding'] });
  let clock = 0;
  const pending = await runEscrowAction({ ...never.deps, action: 'fund', status: 'awaiting_funding', timeoutMs: 8000, now: () => clock, sleep: async ms => { clock += ms; } });
  assert.equal(pending.settled, false, 'reported as still confirming, never as a network failure');
});

test('other submit errors still fail the flow', async () => {
  const h = flowHarness({ submitResult: () => { throw apiError(410, 'La operacion expiro.'); } });
  await assert.rejects(() => runEscrowAction({ ...h.deps, action: 'fund' }), error => error.kind === 'intent_expired');
});

// ---------------------------------------------------------------- polling

test('waitForEscrowStatus polls with growing delays until the expected status shows up', async () => {
  const h = flowHarness({ syncStatuses: ['awaiting_funding', 'awaiting_funding', 'funded'] });
  const delays = [];
  const result = await waitForEscrowStatus({ ...h.deps, expected: ['funded'], status: 'awaiting_funding', sleep: async ms => { delays.push(ms); } });
  assert.deepEqual(result, { status: 'funded', settled: true });
  assert.deepEqual(delays, [1500, 2500, 4000]);
  assert.equal(h.calls.filter(c => c[0] === 'sync').length, 3);
  assert.ok(h.calls.every(c => c[2] === ESCROW_ID || c[0] !== 'sync'));
});

test('waitForEscrowStatus gives up without failing when time runs out', async () => {
  const h = flowHarness({ syncStatuses: ['awaiting_funding'] });
  let clock = 0;
  const result = await waitForEscrowStatus({
    ...h.deps, expected: ['funded'], status: 'awaiting_funding', timeoutMs: 20000, now: () => clock,
    sleep: async ms => { clock += ms; },
  });
  assert.deepEqual(result, { status: 'awaiting_funding', settled: false });
  assert.ok(h.calls.length >= 3 && h.calls.length < 12);
});

test('waitForEscrowStatus stops with an error when the escrow turns out tampered', async () => {
  const h = flowHarness({ syncStatuses: ['tampered'] });
  await assert.rejects(() => waitForEscrowStatus({ ...h.deps, expected: ['funded'], status: 'awaiting_funding' }), error => error.kind === 'tampered_escrow');
  await assert.rejects(() => waitForEscrowStatus({ ...h.deps, expected: ['funded'], status: 'tampered' }), error => error.kind === 'tampered_escrow');
});

test('waitForEscrowStatus tolerates polling hiccups but not a lost session', async () => {
  const hiccup = flowHarness({ syncStatuses: [apiError(502), apiError(429), 'funded'] });
  const slept = [];
  const result = await waitForEscrowStatus({ ...hiccup.deps, expected: ['funded'], status: 'awaiting_funding', sleep: async ms => { slept.push(ms); } });
  assert.equal(result.settled, true);
  assert.ok(slept.includes(5000), 'backs off after a 429');
  const expired = flowHarness({ syncStatuses: [apiError(401)] });
  await assert.rejects(() => waitForEscrowStatus({ ...expired.deps, expected: ['funded'], status: 'awaiting_funding' }), error => error.kind === 'session');
});

test('later statuses also settle an earlier action (the chain can skip states)', async () => {
  const h = flowHarness({ submitResult: { txHash: HASH, escrowStatus: 'delivered' } });
  const result = await runEscrowAction({ ...h.deps, action: 'fund' });
  assert.equal(result.settled, true);
  assert.equal(h.calls.filter(c => c[0] === 'sync').length, 0);
});

// ---------------------------------------------------------------- fund flow (2 signatures)

test('fundSteps: a draft needs deploy then fund, a deployed escrow only fund', () => {
  assert.deepEqual(fundSteps('draft'), ['deploy', 'fund']);
  assert.deepEqual(fundSteps('awaiting_funding'), ['fund']);
});

test('runFundFlow runs both signatures in order and reports each step', async () => {
  const ran = [];
  const steps = [];
  const outcome = await runFundFlow({
    status: 'draft', onStep: step => steps.push(step),
    run: async (action, status) => { ran.push([action, status]); return { status: action === 'deploy' ? 'awaiting_funding' : 'funded', settled: true }; },
  });
  assert.deepEqual(ran, [['deploy', 'draft'], ['fund', 'awaiting_funding']]);
  assert.deepEqual(steps, [{ index: 1, total: 2, action: 'deploy' }, { index: 2, total: 2, action: 'fund' }]);
  assert.equal(outcome.status, 'funded');
});

test('runFundFlow resumes at the second signature and stops if the first is not confirmed yet', async () => {
  const ran = [];
  await runFundFlow({ status: 'awaiting_funding', run: async action => { ran.push(action); return { status: 'funded', settled: true }; } });
  assert.deepEqual(ran, ['fund']);
  const second = [];
  await assert.rejects(() => runFundFlow({ status: 'draft', run: async action => { second.push(action); return { status: 'draft', settled: false }; } }), error => error.kind === 'conflict');
  assert.deepEqual(second, ['deploy']);
});

// ---------------------------------------------------------------- availability, data, helpers

test('probeEscrowAvailability reads escrow_disabled without touching real escrows', async () => {
  const probe = error => probeEscrowAvailability({ getToken: async () => 'tok', api: { syncEscrow: async () => { throw error; } } });
  assert.equal(await probe(Object.assign(new Error('off'), { status: 503, code: 'escrow_disabled' })), 'disabled');
  assert.equal(await probe(Object.assign(new Error('nf'), { status: 404 })), 'enabled');
  assert.equal(await probe(Object.assign(new Error('boom'), { status: 502 })), 'unknown');
  assert.equal(await probeEscrowAvailability({ getToken: async () => 'tok', api: { syncEscrow: async () => ({}) } }), 'enabled');
});

test('createDataService escrow calls validate before touching the network', async () => {
  const data = createDataService({ client: null });
  await assert.rejects(() => data.requestEscrowAction('tok', { escrowId: ESCROW_ID, action: 'resolve', signer: SIGNER }), /Acción no válida/);
  await assert.rejects(() => data.requestEscrowAction('tok', { escrowId: 'x', action: 'fund', signer: SIGNER }), /no válidos/);
  const seen = [];
  const fetcher = async (path, init) => { seen.push([path, JSON.parse(init.body), init.headers.Authorization]); return { ok: true, status: 201, json: async () => ({ intentId: INTENT_ID }) }; };
  await data.requestEscrowAction('tok', { escrowId: ESCROW_ID, action: 'dispute', signer: SIGNER, reason: '  tarde  ' }, fetcher);
  assert.deepEqual(seen[0], ['/api/escrow-action', { escrowId: ESCROW_ID, action: 'dispute', signer: SIGNER, reason: 'tarde' }, 'Bearer tok']);
});

test('loadPublicEscrow calls ayn_public_escrow and returns null when nothing matches', async () => {
  const calls = [];
  const row = { business_name: 'Café', amount: '5.0000000', asset_code: 'USDC', asset_issuer: USDC_TESTNET_ISSUER, concept: '', status: 'draft', expires_at: '2099-01-01T00:00:00Z', merchant_address: SIGNER, wallet_verified: true, contract_id: null, payer_address: null, network: 'testnet' };
  const client = { rpc: async (name, args) => { calls.push([name, args]); return { data: [row], error: null }; } };
  const escrow = await loadPublicEscrow(client, ESCROW_ID);
  assert.deepEqual(calls, [['ayn_public_escrow', { p_id: ESCROW_ID }]]);
  assert.equal(escrow.amount, '5');
  assert.equal(await loadPublicEscrow({ rpc: async () => ({ data: [], error: null }) }, ESCROW_ID), null);
  await assert.rejects(loadPublicEscrow({ rpc: async () => ({ data: null, error: { message: 'boom' } }) }, ESCROW_ID), /boom/);
  await assert.rejects(loadPublicEscrow(null, ESCROW_ID), /unconfigured/);
});

test('payerReadiness checks account, USDC line of trust and balance', () => {
  const usdc = amount => ({ code: 'USDC', issuer: USDC_TESTNET_ISSUER, amount });
  const base = { amount: '5', issuer: USDC_TESTNET_ISSUER };
  assert.equal(payerReadiness({ ...base, snapshot: null }).state, 'no_account');
  assert.equal(payerReadiness({ ...base, snapshot: { balances: [{ code: 'XLM', issuer: '', amount: '10' }] } }).state, 'no_trustline');
  assert.equal(payerReadiness({ ...base, snapshot: { balances: [{ code: 'USDC', issuer: OTHER, amount: '99' }] } }).state, 'no_trustline');
  assert.equal(payerReadiness({ ...base, snapshot: { balances: [usdc('4.9999999')] } }).state, 'low_balance');
  assert.equal(payerReadiness({ ...base, snapshot: { balances: [usdc('5.0000000')] } }).state, 'ok');
  assert.equal(payerReadiness({ ...base, snapshot: { balances: [usdc('1000000.5')] } }).state, 'ok');
});

test('viewerRole: anonymous, merchant, payer, unknown and other', () => {
  const escrow = { address: SIGNER, payerAddress: '' };
  const fixed = { address: SIGNER, payerAddress: OTHER };
  assert.equal(viewerRole({ loggedIn: false, escrow }), 'anonymous');
  assert.equal(viewerRole({ loggedIn: true, isOwner: true, escrow }), 'merchant');
  assert.equal(viewerRole({ loggedIn: true, escrow }), 'payer');
  assert.equal(viewerRole({ loggedIn: true, escrow: fixed }), 'unknown');
  assert.equal(viewerRole({ loggedIn: true, escrow: fixed, viewerAddress: OTHER }), 'payer');
  assert.equal(viewerRole({ loggedIn: true, escrow: fixed, viewerAddress: `G${'C'.repeat(55)}` }), 'other');
  assert.equal(viewerRole({ loggedIn: true, escrow, viewerAddress: SIGNER }), 'other');
});

test('the return hash only remembers escrow pages and only once', () => {
  const store = new Map();
  const storage = { getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: k => store.delete(k) };
  assert.equal(rememberReturnHash('#/app/wallet', storage), false);
  assert.equal(rememberReturnHash('https://evil.test/#/escrow/' + ESCROW_ID, storage), false);
  assert.equal(takeReturnHash(storage), '');
  assert.equal(rememberReturnHash(`#/escrow/${ESCROW_ID.toUpperCase()}/?x=1`, storage, 1000), true);
  assert.equal(takeReturnHash(storage, 2000), `#/escrow/${ESCROW_ID}`);
  assert.equal(takeReturnHash(storage, 2000), '');
  rememberReturnHash(`#/escrow/${ESCROW_ID}`, storage, 1000);
  assert.equal(takeReturnHash(storage, 1000 + 31 * 60 * 1000), '', 'expired');
  store.set('aynqora_return_hash', JSON.stringify({ hash: 'javascript:alert(1)', at: 1 }));
  assert.equal(takeReturnHash(storage, 2), '');
  assert.equal(takeReturnHash(null), '');
});

test('escrowLinkFor builds an origin+pathname hash link', () => {
  assert.equal(escrowLinkFor(ESCROW_ID, { origin: 'https://aynqora.vercel.app', pathname: '/' }), `https://aynqora.vercel.app/#/escrow/${ESCROW_ID}`);
});
