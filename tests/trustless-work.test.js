// Trustless Work client against a SIMULATED fetch. Fixtures follow the v2 docs; nothing here talks to the real API.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createTrustlessWorkClient, TwError, parseUnsignedResponse, parseSendResponse, parseEscrowResponse, parseBalanceResponse,
} from '../api/_lib/trustless-work.js';
import { CONTRACT, ENV, onchainEscrow, problem, jsonResponse, payer, unsignedXdr } from './escrow-fixtures.js';

const BASE = 'https://beta.api.trustlesswork.com';
const KEY = ENV.TRUSTLESS_WORK_API_KEY;

function clientWith(handler, timeoutMs) {
  const calls = [];
  const fetchImpl = async (url, options) => { calls.push({ url, options }); return handler(url, options); };
  return { client: createTrustlessWorkClient({ apiKey: KEY, baseUrl: BASE, fetchImpl, timeoutMs }), calls };
}

test('buildAction posts to the documented v2 route with x-api-key, timeout and redirect:error', async () => {
  const unsigned = unsignedXdr(payer);
  const { client, calls } = clientWith(() => jsonResponse(200, { unsignedXdr: unsigned.xdr, txHash: unsigned.hash, contractId: CONTRACT }));
  const result = await client.buildAction('deploy', { signer: payer.address });
  assert.deepEqual(result, { unsignedXdr: unsigned.xdr, txHash: unsigned.hash, contractId: CONTRACT });
  assert.equal(calls[0].url, BASE + '/escrow/single-release/v2/deploy');
  assert.equal(calls[0].options.method, 'POST');
  assert.equal(calls[0].options.redirect, 'error');
  assert.equal(calls[0].options.headers['x-api-key'], KEY);
  assert.ok(calls[0].options.signal instanceof AbortSignal);
  assert.deepEqual(JSON.parse(calls[0].options.body), { signer: payer.address });
  const paths = { fund: 'fund', deliver: 'change-milestone-status', approve_release: 'approve-and-release-milestones', dispute: 'dispute' };
  for (const [action, path] of Object.entries(paths)) {
    await client.buildAction(action, {});
    assert.equal(calls.at(-1).url, BASE + '/escrow/single-release/v2/' + path);
  }
  await assert.rejects(client.buildAction('resolve', {}), /unknown_action/);
});

test('reads use the on-chain endpoints', async () => {
  const { client, calls } = clientWith(url => url.includes('escrow-balances')
    ? jsonResponse(200, [{ address: CONTRACT, balance: 5, decimals: 7 }])
    : jsonResponse(200, onchainEscrow()));
  const escrow = await client.getEscrow(CONTRACT);
  assert.equal(escrow.contractId, CONTRACT);
  assert.equal(calls[0].url, BASE + '/escrow/single-release/v2/' + CONTRACT);
  assert.equal(calls[0].options.method, 'GET');
  assert.equal(await client.getBalance(CONTRACT), 50000000n);
  assert.equal(calls[1].url, BASE + '/escrow/single-release/v2/escrow-balances?addresses=' + CONTRACT);
  await assert.rejects(client.getEscrow('../admin'), /invalid_contract/);
});

test('Problem Details map to generic errors that never echo upstream detail', async () => {
  const cases = [
    [401, 'AUTH_CREDENTIAL_MISSING', 'auth', 502],
    [403, 'AUTH_INSUFFICIENT_ROLE', 'auth', 502],
    [403, 'ESCROW_SIGNER_MUST_BE_APPROVER_AND_RELEASE_SIGNER', 'rejected', 422],
    [422, 'ESCROW_NOT_FUNDED', 'rejected', 422],
    [429, 'RATE_LIMITED', 'rate_limited', 429],
    [500, 'INTERNAL', 'unavailable', 502],
  ];
  for (const [status, code, kind, httpStatus] of cases) {
    const { client } = clientWith(() => jsonResponse(status, problem(status, code)));
    const error = await client.buildAction('fund', {}).catch(e => e);
    assert.ok(error instanceof TwError, code);
    assert.equal(error.kind, kind, code);
    assert.equal(error.httpStatus, httpStatus, code);
    assert.equal(error.code, code);
    assert.doesNotMatch(error.publicMessage, /secret upstream detail|testkey/);
    assert.match(error.publicMessage, /ref\. trace-123/);
  }
  const { client } = clientWith(() => jsonResponse(500, problem(500, 'X', '<script>')));
  const error = await client.buildAction('fund', {}).catch(e => e);
  assert.doesNotMatch(error.publicMessage, /script/, 'traceId is only echoed when it is a safe token');
});

test('malformed responses are rejected', async () => {
  const unsigned = unsignedXdr(payer);
  const bad = [
    [200, 'not json'],
    [200, []],
    [200, { unsignedXdr: unsigned.xdr }],
    [200, { unsignedXdr: unsigned.xdr, txHash: 'ABC' }],
    [200, { unsignedXdr: 42, txHash: unsigned.hash }],
    [302, {}],
  ];
  for (const [status, body] of bad) {
    const raw = typeof body === 'string' ? body : JSON.stringify(body);
    const { client } = clientWith(() => ({ ok: false, status, text: async () => raw }));
    const error = await client.buildAction('fund', {}).catch(e => e);
    assert.ok(error instanceof TwError, raw);
  }
  // deploy must return the predicted contract id
  assert.throws(() => parseUnsignedResponse({ unsignedXdr: unsigned.xdr, txHash: unsigned.hash }, { requireContractId: true }), TwError);
  assert.throws(() => parseUnsignedResponse({ unsignedXdr: unsigned.xdr, txHash: unsigned.hash, contractId: 'GABC' }), TwError);
  assert.throws(() => parseEscrowResponse(onchainEscrow({ roles: { ...onchainEscrow().roles, admin: 'nope' } })), TwError);
  assert.throws(() => parseEscrowResponse(onchainEscrow({ released: 'true' })), TwError);
  assert.throws(() => parseEscrowResponse(onchainEscrow({ amount: 'lots' })), TwError);
  assert.throws(() => parseBalanceResponse([{ address: CONTRACT, balance: 5, decimals: 6 }], CONTRACT), TwError);
  assert.throws(() => parseBalanceResponse([{ address: 'C' + 'Z'.repeat(55), balance: 5, decimals: 7 }], CONTRACT), TwError);
  assert.throws(() => parseBalanceResponse({ data: [] }, CONTRACT), TwError);
  const huge = 'x'.repeat(300 * 1024);
  const { client } = clientWith(() => ({ ok: true, status: 200, text: async () => huge }));
  assert.equal((await client.getEscrow(CONTRACT).catch(e => e)).kind, 'malformed');
});

test('oversized streamed bodies are cut while reading, not after buffering', async () => {
  let pulled = 0;
  const stream = new ReadableStream({
    pull(controller) { pulled++; controller.enqueue(new Uint8Array(64 * 1024).fill(32)); if (pulled > 100) controller.close(); },
  });
  const { client } = clientWith(() => new Response(stream, { status: 200 }));
  const error = await client.getEscrow(CONTRACT).catch(e => e);
  assert.equal(error.kind, 'malformed');
  assert.ok(pulled < 10, 'stopped after ~256 KB (' + pulled + ' chunks)');
  const { client: ok } = clientWith(() => new Response(JSON.stringify(onchainEscrow()), { status: 200 }));
  assert.equal((await ok.getEscrow(CONTRACT)).contractId, CONTRACT);
});

test('send-transaction: the three documented shapes', () => {
  const hash = 'a'.repeat(64);
  assert.deepEqual(parseSendResponse({ txHash: hash, ledger: 10, code: 'STELLAR_TX_SUBMITTED', message: 'ok' }),
    { txHash: hash, ledger: 10, code: 'STELLAR_TX_SUBMITTED', contractId: null });
  assert.deepEqual(parseSendResponse({ txHash: hash, ledger: 10, contractId: CONTRACT, escrow: {} }),
    { txHash: hash, ledger: 10, code: null, contractId: CONTRACT });
  assert.equal(parseSendResponse({ txHash: hash, ledger: 10, code: 'STELLAR_TX_SUBMITTED_INDEXER_LAGGING' }).code, 'STELLAR_TX_SUBMITTED_INDEXER_LAGGING');
  assert.throws(() => parseSendResponse({ txHash: hash, ledger: 10, code: 'SOMETHING_ELSE' }), TwError);
  assert.throws(() => parseSendResponse({ txHash: hash, ledger: 10 }), TwError);
  assert.throws(() => parseSendResponse({ txHash: hash, ledger: -1, code: 'STELLAR_TX_SUBMITTED' }), TwError);
});

test('timeouts and network failures become a generic unavailable error', async () => {
  const { client } = clientWith((url, options) => new Promise((resolve, reject) => {
    // AbortSignal.timeout() does not keep the event loop alive (a real fetch does, through its socket),
    // so Node 22 would end the test early; this ref'd timer stands in for the socket.
    const keepAlive = setTimeout(() => {}, 5000);
    options.signal.addEventListener('abort', () => {
      clearTimeout(keepAlive);
      reject(options.signal.reason);
    });
  }), 20);
  const error = await client.sendTransaction('AAAA').catch(e => e);
  assert.equal(error.kind, 'unavailable');
  assert.equal(error.httpStatus, 502);
  const { client: offline } = clientWith(() => { throw new TypeError('fetch failed: redirect'); });
  assert.equal((await offline.getEscrow(CONTRACT).catch(e => e)).kind, 'unavailable');
});

test('client refuses to start without key or base URL', () => {
  assert.throws(() => createTrustlessWorkClient({ apiKey: '', baseUrl: BASE }), /not_configured/);
  assert.throws(() => createTrustlessWorkClient({ apiKey: KEY, baseUrl: '' }), /not_configured/);
});
