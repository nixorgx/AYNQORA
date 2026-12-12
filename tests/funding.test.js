import test from 'node:test';
import assert from 'node:assert/strict';
import handler from '../api/fund-testnet.js';
import { requestTestnetFunding, waitForTestnetAccount } from '../src/funding.js';

const ADDRESS = 'G' + 'A'.repeat(55);
const USER = '12345678-1234-1234-1234-123456789012';
const TOKEN = 'x'.repeat(40);
const response = (status, data = {}) => ({ ok: status >= 200 && status < 300, status, json: async () => data });

async function runEndpoint({ method = 'POST', address = ADDRESS, auth = 'Bearer ' + TOKEN, origin = 'https://aynqora.vercel.app', fetcher } = {}) {
  const oldFetch = globalThis.fetch;
  const oldUrl = process.env.SUPABASE_URL;
  const oldKey = process.env.SUPABASE_PUBLISHABLE_KEY;
  process.env.SUPABASE_URL = 'https://valid-project.supabase.co';
  process.env.SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_abcdefghijklmnopqrstuvwxyz';
  globalThis.fetch = fetcher || (async () => { throw Error('Unexpected fetch'); });
  const res = { statusCode: 0, headers: {}, setHeader(k, v) { this.headers[k] = v; }, end(text) { this.body = JSON.parse(text); } };
  try {
    await handler({ method, headers: { authorization: auth, origin, host: 'aynqora.vercel.app' }, body: { address } }, res);
    return res;
  } finally {
    globalThis.fetch = oldFetch;
    if (oldUrl === undefined) delete process.env.SUPABASE_URL;
    else process.env.SUPABASE_URL = oldUrl;
    if (oldKey === undefined) delete process.env.SUPABASE_PUBLISHABLE_KEY;
    else process.env.SUPABASE_PUBLISHABLE_KEY = oldKey;
  }
}

test('rejects GET, invalid wallet, missing bearer and foreign origin without contacting Friendbot', async () => {
  let calls = 0;
  const fetcher = async () => { calls++; return response(200); };
  assert.equal((await runEndpoint({ method: 'GET', fetcher })).statusCode, 405);
  assert.equal((await runEndpoint({ address: 'S' + 'A'.repeat(55), fetcher })).statusCode, 400);
  assert.equal((await runEndpoint({ auth: '', fetcher })).statusCode, 401);
  assert.equal((await runEndpoint({ origin: 'https://attacker.invalid', fetcher })).statusCode, 403);
  assert.equal(calls, 0);
});

test('rejects requests for an unlinked wallet using the owner-scoped Supabase query', async () => {
  const res = await runEndpoint({ fetcher: async (url, options) => {
    if (url.includes('/auth/v1/user')) return response(200, { id: USER });
    if (url.includes('/rest/v1/ayn_wallets')) {
      assert.match(url, /public_key=eq\.G/);
      assert.equal(options.headers.Authorization, 'Bearer ' + TOKEN);
      return response(200, []);
    }
    throw Error('Friendbot was called for an unlinked wallet');
  }});
  assert.equal(res.statusCode, 403);
});

test('rejects a linked but unverified wallet before contacting Horizon or Friendbot', async () => {
  const res = await runEndpoint({ fetcher: async url => {
    if (url.includes('/auth/v1/user')) return response(200, { id: USER });
    if (url.includes('/rest/v1/ayn_wallets')) {
      assert.match(url, /verified_at=not\.is\.null/);
      return response(200, [{ id: 'wallet', verified_at: null }]);
    }
    throw Error('Horizon/Friendbot called for an unverified wallet');
  }});
  assert.equal(res.statusCode, 403);
  assert.match(res.body.message, /Verifica la propiedad/);
});

test('already active Testnet wallet is never re-funded', async () => {
  let friendbotCalls = 0;
  const res = await runEndpoint({ fetcher: async url => {
    if (url.includes('/auth/v1/user')) return response(200, { id: USER });
    if (url.includes('/rest/v1/ayn_wallets')) return response(200, [{ id: 'wallet', verified_at: '2026-12-10T00:00:00Z' }]);
    if (url.includes('horizon-testnet.stellar.org/accounts/')) return response(200, { balances: [] });
    if (url.includes('friendbot.stellar.org')) friendbotCalls++;
    return response(200);
  }});
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.status, 'active');
  assert.equal(friendbotCalls, 0);
});

test('new linked account requests activation after Horizon says 404', async () => {
  const calls = [];
  const res = await runEndpoint({ fetcher: async url => {
    calls.push(url);
    if (url.includes('/auth/v1/user')) return response(200, { id: USER });
    if (url.includes('/rest/v1/ayn_wallets')) return response(200, [{ id: 'wallet', verified_at: '2026-12-10T00:00:00Z' }]);
    if (url.includes('horizon-testnet.stellar.org/accounts/')) return response(404);
    if (url.includes('friendbot.stellar.org/?addr=')) return response(200, {});
    throw Error('Unexpected fetch');
  }});
  assert.equal(res.statusCode, 202);
  assert.equal(res.body.status, 'submitted');
  assert.equal(calls.length, 4);
  assert.match(res.headers['Cache-Control'], /no-store/);
});

test('Friendbot throttling is not presented as completed activation', async () => {
  const res = await runEndpoint({ fetcher: async url => {
    if (url.includes('/auth/v1/user')) return response(200, { id: USER });
    if (url.includes('/rest/v1/ayn_wallets')) return response(200, [{ id: 'wallet', verified_at: '2026-12-10T00:00:00Z' }]);
    if (url.includes('horizon-testnet.stellar.org/accounts/')) return response(404);
    if (url.includes('friendbot.stellar.org')) return response(429);
    throw Error('Unexpected fetch');
  }});
  assert.equal(res.statusCode, 429);
  assert.equal(res.body.status, undefined);
});

test('client sends a protected same-origin POST and surfaces server errors', async () => {
  let calls = 0;
  const result = await requestTestnetFunding(ADDRESS, TOKEN, async (url, init) => {
    calls++;
    assert.equal(url, '/api/fund-testnet');
    assert.equal(init.method, 'POST');
    assert.equal(init.headers.Authorization, 'Bearer ' + TOKEN);
    assert.deepEqual(JSON.parse(init.body), { address: ADDRESS });
    return response(202, { status: 'submitted' });
  });
  assert.equal(result.status, 'submitted');
  assert.equal(calls, 1);
  await assert.rejects(requestTestnetFunding('S' + 'A'.repeat(55), TOKEN, () => { calls++; }), /direcci/i);
  await assert.rejects(requestTestnetFunding(ADDRESS, '', () => { calls++; }), /sesi/i);
  assert.equal(calls, 1);
  await assert.rejects(requestTestnetFunding(ADDRESS, TOKEN, () => response(429, { message: 'Try later' })), /Try later/);
});

test('client only shows activated balance after an actual Horizon response', async () => {
  let calls = 0;
  assert.equal(await waitForTestnetAccount(ADDRESS, async () => response(++calls === 2 ? 200 : 404), async () => {}, 3), true);
  assert.equal(calls, 2);
  assert.equal(await waitForTestnetAccount(ADDRESS, async () => response(404), async () => {}, 3), false);
});
