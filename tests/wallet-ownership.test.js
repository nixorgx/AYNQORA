import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, sign as cryptoSign } from 'node:crypto';
import {
  createChallenge, parseChallengeMessage, evaluateChallenge, verifySep53Signature, sep53Digest, hashNonce,
  decodeStellarPublicKey, encodeStellarPublicKey, isValidStellarPublicKey, decodeSignature, CHALLENGE_TTL_MS,
} from '../api/_lib/wallet-ownership.js';
import { serverConfig, serviceHeaders, expectedDomain } from '../api/_lib/server.js';
import challengeHandler from '../api/wallet-challenge.js';
import verifyHandler from '../api/verify-wallet.js';
import { normalizeSignature, proveWalletOwnership, signOwnershipChallenge } from '../src/ownership.js';

const USER = '12345678-1234-4234-8234-123456789012';
const OTHER_USER = '87654321-4321-4321-8321-210987654321';
const TOKEN = 'x'.repeat(40);
const SERVICE_KEY = 'sb_secret_' + 'z'.repeat(30);
const DOMAIN = 'aynqora.vercel.app';
const NOW = Date.parse('2026-12-10T12:00:00.000Z');
const PASSPHRASE = 'Test SDF Network ; September 2015';

function makeWallet() {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const raw = Buffer.from(publicKey.export({ format: 'jwk' }).x, 'base64url');
  const address = encodeStellarPublicKey(raw);
  return { address, sign: message => cryptoSign(null, sep53Digest(message), privateKey).toString('base64') };
}
const fixedBytes = n => Buffer.alloc(n, 7);
const response = (status, data = {}) => ({ ok: status >= 200 && status < 300, status, json: async () => data });

// ---------- pure logic ----------

test('StrKey round-trips and rejects bad checksums or secret seeds', () => {
  const { address } = makeWallet();
  assert.equal(isValidStellarPublicKey(address), true);
  assert.equal(encodeStellarPublicKey(decodeStellarPublicKey(address)), address);
  const tampered = address.slice(0, 50) + (address[50] === 'A' ? 'B' : 'A') + address.slice(51);
  assert.equal(isValidStellarPublicKey(tampered), false);
  assert.equal(isValidStellarPublicKey('G' + 'A'.repeat(55)), false);
  assert.equal(isValidStellarPublicKey('S' + address.slice(1)), false);
});

test('challenge contains domain, user, address, random nonce and a 5 minute expiry', () => {
  const { address } = makeWallet();
  const challenge = createChallenge({ domain: DOMAIN, userId: USER, address, now: NOW });
  assert.match(challenge.nonce, /^[a-f0-9]{64}$/);
  assert.equal(challenge.nonceHash, hashNonce(challenge.nonce));
  assert.notEqual(challenge.nonceHash, challenge.nonce);
  assert.equal(Date.parse(challenge.expiresAt) - NOW, CHALLENGE_TTL_MS);
  assert.equal(CHALLENGE_TTL_MS, 5 * 60 * 1000);
  for (const part of [DOMAIN, USER, address, challenge.nonce, challenge.expiresAt]) assert.ok(challenge.message.includes(part));
  const again = createChallenge({ domain: DOMAIN, userId: USER, address, now: NOW });
  assert.notEqual(again.nonce, challenge.nonce, 'nonces come from crypto.randomBytes');
  assert.deepEqual(parseChallengeMessage(challenge.message), {
    domain: DOMAIN, userId: USER, address, nonce: challenge.nonce, issuedAt: challenge.issuedAt, expiresAt: challenge.expiresAt,
  });
});

test('challenge creation rejects invalid inputs and short randomness', () => {
  const { address } = makeWallet();
  assert.throws(() => createChallenge({ domain: 'bad domain', userId: USER, address }), /invalid_domain/);
  assert.throws(() => createChallenge({ domain: DOMAIN, userId: 'nope', address }), /invalid_user/);
  assert.throws(() => createChallenge({ domain: DOMAIN, userId: USER, address: 'G' + 'A'.repeat(55) }), /invalid_address/);
  assert.throws(() => createChallenge({ domain: DOMAIN, userId: USER, address, randomBytes: () => fixedBytes(8) }), /invalid_nonce/);
});

test('parser rejects tampered or non-canonical messages', () => {
  const { address } = makeWallet();
  const { message } = createChallenge({ domain: DOMAIN, userId: USER, address, now: NOW });
  assert.equal(parseChallengeMessage(message + '\n'), null);
  assert.equal(parseChallengeMessage(message.replace('Network: Stellar Testnet', 'Network: Stellar Mainnet')), null);
  assert.equal(parseChallengeMessage(message.replace('Domain: ', 'Domain:  ')), null);
  assert.equal(parseChallengeMessage(message.replace(/Nonce: [a-f0-9]+/, 'Nonce: 1234')), null);
  assert.equal(parseChallengeMessage('x'.repeat(5000)), null);
  assert.equal(parseChallengeMessage(undefined), null);
});

test('evaluateChallenge enforces owner, address, nonce, single use and expiry', () => {
  const { address } = makeWallet();
  const c = createChallenge({ domain: DOMAIN, userId: USER, address, now: NOW });
  const row = { user_id: USER, public_key: address, nonce_hash: c.nonceHash, expires_at: c.expiresAt, used_at: null };
  const ctx = { userId: USER, address, nonce: c.nonce, expiresAt: c.expiresAt, now: NOW + 1000 };
  assert.deepEqual(evaluateChallenge(row, ctx), { ok: true });
  assert.equal(evaluateChallenge(null, ctx).reason, 'not_found');
  assert.equal(evaluateChallenge({ ...row, user_id: OTHER_USER }, ctx).reason, 'wrong_user');
  assert.equal(evaluateChallenge({ ...row, public_key: makeWallet().address }, ctx).reason, 'wrong_address');
  assert.equal(evaluateChallenge(row, { ...ctx, nonce: 'f'.repeat(64) }).reason, 'nonce_mismatch');
  assert.equal(evaluateChallenge(row, { ...ctx, expiresAt: new Date(NOW + 10 * 60000).toISOString() }).reason, 'expiry_mismatch');
  assert.equal(evaluateChallenge({ ...row, used_at: new Date(NOW).toISOString() }, ctx).reason, 'used');
  assert.equal(evaluateChallenge(row, { ...ctx, now: NOW + CHALLENGE_TTL_MS }).reason, 'expired');
  assert.equal(evaluateChallenge(row, { ...ctx, now: NOW + CHALLENGE_TTL_MS + 1 }).reason, 'expired');
});

test('SEP-53 signature verifies only for the right key and exact message', () => {
  const wallet = makeWallet();
  const other = makeWallet();
  const { message } = createChallenge({ domain: DOMAIN, userId: USER, address: wallet.address, now: NOW });
  const signature = wallet.sign(message);
  assert.equal(verifySep53Signature(wallet.address, message, signature), true);
  assert.equal(verifySep53Signature(wallet.address, message, Buffer.from(signature, 'base64').toString('hex')), true);
  assert.equal(verifySep53Signature(other.address, message, signature), false);
  assert.equal(verifySep53Signature(wallet.address, message + ' ', signature), false);
  assert.equal(verifySep53Signature(wallet.address, message, other.sign(message)), false);
  assert.equal(verifySep53Signature(wallet.address, message, 'not-a-signature'), false);
  assert.equal(verifySep53Signature(wallet.address, message, ''), false);
  // A raw signature without the SEP-53 prefix must not be accepted.
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  const address = encodeStellarPublicKey(Buffer.from(publicKey.export({ format: 'jwk' }).x, 'base64url'));
  const raw = cryptoSign(null, Buffer.from(message), privateKey).toString('base64');
  assert.equal(verifySep53Signature(address, message, raw), false);
  assert.equal(decodeSignature('A'.repeat(10)), null);
});

test('server config requires a distinct service-role key and sends sb_secret only as apikey', () => {
  const base = { SUPABASE_URL: 'https://valid-project.supabase.co', SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_abcdefghijklmnop' };
  assert.equal(serverConfig(base), null);
  assert.equal(serverConfig({ ...base, SUPABASE_SERVICE_ROLE_KEY: base.SUPABASE_PUBLISHABLE_KEY }), null);
  const config = serverConfig({ ...base, SUPABASE_SERVICE_ROLE_KEY: SERVICE_KEY });
  assert.equal(config.serviceKey, SERVICE_KEY);
  assert.equal(serviceHeaders(config).apikey, SERVICE_KEY);
  assert.equal(serviceHeaders(config).Authorization, undefined);
  assert.equal(expectedDomain({ headers: { host: 'Evil Host' } }, {}), '');
  assert.equal(expectedDomain({ headers: { host: 'preview.vercel.app' } }, { AYNQORA_APP_DOMAIN: DOMAIN }), DOMAIN);
});

// ---------- endpoints ----------

async function run(handler, { body, auth = 'Bearer ' + TOKEN, origin = 'https://' + DOMAIN, method = 'POST', fetcher, serviceKey = SERVICE_KEY } = {}) {
  const saved = { ...process.env };
  const oldFetch = globalThis.fetch;
  process.env.SUPABASE_URL = 'https://valid-project.supabase.co';
  process.env.SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_abcdefghijklmnopqrstuvwxyz';
  if (serviceKey) process.env.SUPABASE_SERVICE_ROLE_KEY = serviceKey; else delete process.env.SUPABASE_SERVICE_ROLE_KEY;
  delete process.env.AYNQORA_APP_DOMAIN;
  globalThis.fetch = fetcher || (async () => { throw Error('Unexpected fetch'); });
  const res = { statusCode: 0, headers: {}, setHeader(k, v) { this.headers[k] = v; }, end(text) { this.body = JSON.parse(text); } };
  try {
    await handler({ method, headers: { authorization: auth, origin, host: DOMAIN }, body }, res);
    return res;
  } finally {
    globalThis.fetch = oldFetch;
    for (const key of Object.keys(process.env)) if (!(key in saved)) delete process.env[key];
    Object.assign(process.env, saved);
  }
}

test('wallet-challenge rejects without session, bad method, foreign origin or missing server key, before any fetch', async () => {
  const { address } = makeWallet();
  let calls = 0;
  const fetcher = async () => { calls++; return response(200); };
  assert.equal((await run(challengeHandler, { body: { address }, auth: '', fetcher })).statusCode, 401);
  assert.equal((await run(challengeHandler, { body: { address }, method: 'GET', fetcher })).statusCode, 405);
  assert.equal((await run(challengeHandler, { body: { address }, origin: 'https://attacker.invalid', fetcher })).statusCode, 403);
  assert.equal((await run(challengeHandler, { body: { address: 'G' + 'A'.repeat(55) }, fetcher })).statusCode, 400);
  assert.equal((await run(challengeHandler, { body: { address }, serviceKey: '', fetcher })).statusCode, 503);
  assert.equal(calls, 0);
});

test('wallet-challenge rejects an invalid JWT and unlinked wallets', async () => {
  const { address } = makeWallet();
  const invalid = await run(challengeHandler, { body: { address }, fetcher: async url => {
    if (url.includes('/auth/v1/user')) return response(401, {});
    throw Error('should stop after auth');
  }});
  assert.equal(invalid.statusCode, 401);
  const unlinked = await run(challengeHandler, { body: { address }, fetcher: async (url, options) => {
    if (url.includes('/auth/v1/user')) return response(200, { id: USER });
    if (url.includes('/rest/v1/ayn_wallets')) { assert.equal(options.headers.Authorization, 'Bearer ' + TOKEN); return response(200, []); }
    throw Error('should not create a challenge');
  }});
  assert.equal(unlinked.statusCode, 403);
});

test('wallet-challenge stores only the nonce hash with the service key and enforces a rate limit', async () => {
  const { address } = makeWallet();
  let stored;
  const res = await run(challengeHandler, { body: { address }, fetcher: async (url, options = {}) => {
    if (url.includes('/auth/v1/user')) return response(200, { id: USER });
    if (url.includes('/rest/v1/ayn_wallets')) return response(200, [{ id: 'w', verified_at: null }]);
    if (url.includes('/rest/v1/ayn_wallet_challenges') && !options.method) {
      assert.equal(options.headers.apikey, SERVICE_KEY);
      return response(200, []);
    }
    if (url.includes('/rest/v1/ayn_wallet_challenges') && options.method === 'POST') {
      assert.equal(options.headers.apikey, SERVICE_KEY);
      stored = JSON.parse(options.body);
      return response(201);
    }
    throw Error('Unexpected fetch ' + url);
  }});
  assert.equal(res.statusCode, 201);
  const parsed = parseChallengeMessage(res.body.message);
  assert.equal(parsed.domain, DOMAIN);
  assert.equal(parsed.userId, USER);
  assert.equal(parsed.address, address);
  assert.equal(stored.id, res.body.challengeId);
  assert.equal(stored.nonce_hash, hashNonce(parsed.nonce));
  assert.equal(JSON.stringify(stored).includes(parsed.nonce), false, 'plain nonce is never stored');
  assert.equal(stored.expires_at, res.body.expiresAt);

  const limited = await run(challengeHandler, { body: { address }, fetcher: async url => {
    if (url.includes('/auth/v1/user')) return response(200, { id: USER });
    if (url.includes('/rest/v1/ayn_wallets')) return response(200, [{ id: 'w', verified_at: null }]);
    if (url.includes('/rest/v1/ayn_wallet_challenges')) return response(200, [1, 2, 3, 4, 5]);
    throw Error('Unexpected fetch');
  }});
  assert.equal(limited.statusCode, 429);
});

function verifyFixture({ used = false, expired = false, signWith, consumeRows = 1 } = {}) {
  const wallet = makeWallet();
  const now = Date.now();
  const c = createChallenge({ domain: DOMAIN, userId: USER, address: wallet.address, now: expired ? now - 10 * 60000 : now });
  const id = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
  const row = { id, user_id: USER, public_key: wallet.address, nonce_hash: c.nonceHash, expires_at: c.expiresAt, used_at: used ? new Date().toISOString() : null };
  const calls = { consume: 0, mark: 0 };
  const fetcher = async (url, options = {}) => {
    if (url.includes('/auth/v1/user')) return response(200, { id: USER });
    if (url.includes('/rest/v1/ayn_wallet_challenges') && !options.method) return response(200, [row]);
    if (url.includes('/rest/v1/ayn_wallet_challenges') && options.method === 'PATCH') {
      calls.consume++;
      assert.match(url, /used_at=is\.null/);
      assert.equal(options.headers.apikey, SERVICE_KEY);
      return response(200, Array.from({ length: consumeRows }, () => row));
    }
    if (url.includes('/rest/v1/ayn_wallets') && options.method === 'PATCH') {
      calls.mark++;
      assert.ok(JSON.parse(options.body).verified_at);
      return response(200, [{ id: 'w' }]);
    }
    throw Error('Unexpected fetch ' + url);
  };
  const signature = (signWith || wallet).sign(c.message);
  return { body: { challengeId: id, address: wallet.address, message: c.message, signature }, fetcher, calls };
}

test('verify-wallet marks verified_at for a valid signature, after consuming the challenge', async () => {
  const f = verifyFixture();
  const res = await run(verifyHandler, f);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.status, 'verified');
  assert.deepEqual(f.calls, { consume: 1, mark: 1 });
});

test('verify-wallet rejects an invalid signature and burns the challenge', async () => {
  const f = verifyFixture({ signWith: makeWallet() });
  const res = await run(verifyHandler, f);
  assert.equal(res.statusCode, 400);
  assert.deepEqual(f.calls, { consume: 1, mark: 0 });
});

test('verify-wallet rejects used, expired and concurrently consumed challenges', async () => {
  const used = verifyFixture({ used: true });
  assert.equal((await run(verifyHandler, used)).statusCode, 410);
  assert.deepEqual(used.calls, { consume: 0, mark: 0 });
  const expired = verifyFixture({ expired: true });
  assert.equal((await run(verifyHandler, expired)).statusCode, 410);
  assert.deepEqual(expired.calls, { consume: 0, mark: 0 });
  const raced = verifyFixture({ consumeRows: 0 });
  assert.equal((await run(verifyHandler, raced)).statusCode, 410);
  assert.deepEqual(raced.calls, { consume: 1, mark: 0 });
});

test('verify-wallet rejects missing session, other users and other domains without marking', async () => {
  const f = verifyFixture();
  assert.equal((await run(verifyHandler, { ...f, auth: '' })).statusCode, 401);
  const other = await run(verifyHandler, { ...f, fetcher: async (url, options) => {
    if (url.includes('/auth/v1/user')) return response(200, { id: OTHER_USER });
    return f.fetcher(url, options);
  }});
  assert.equal(other.statusCode, 400);
  const foreign = createChallenge({ domain: 'phish.example', userId: USER, address: f.body.address, now: Date.now() });
  const wrongDomain = await run(verifyHandler, { ...f, body: { ...f.body, message: foreign.message } });
  assert.equal(wrongDomain.statusCode, 400);
  assert.deepEqual(f.calls, { consume: 0, mark: 0 });
});

// ---------- browser client ----------

test('normalizeSignature accepts base64, hex and Buffer shapes and rejects junk', () => {
  const bytes = Buffer.alloc(64, 1);
  const b64 = bytes.toString('base64');
  assert.equal(normalizeSignature(b64), b64);
  assert.equal(normalizeSignature(bytes.toString('hex')), bytes.toString('hex'));
  assert.equal(normalizeSignature({ type: 'Buffer', data: [...bytes] }), b64);
  assert.equal(normalizeSignature(new Uint8Array(bytes)), b64);
  assert.equal(normalizeSignature(new Uint8Array(10)), '');
  assert.equal(normalizeSignature('hello'), '');
  assert.equal(normalizeSignature(null), '');
});

function fakeWalletApi(wallet, overrides = {}) {
  return {
    async isConnected() { return { isConnected: true }; },
    async requestAccess() { return { address: wallet.address }; },
    async getNetworkDetails() { return { network: 'TESTNET', networkPassphrase: PASSPHRASE }; },
    async signMessage(message, opts) {
      assert.equal(opts.address, wallet.address);
      return { signedMessage: wallet.sign(message), signerAddress: wallet.address };
    },
    ...overrides,
  };
}

test('browser flow signs the server challenge with the connected wallet and submits it', async () => {
  const wallet = makeWallet();
  const c = createChallenge({ domain: DOMAIN, userId: USER, address: wallet.address, now: NOW });
  const posted = [];
  const fetcher = async (url, init) => {
    posted.push([url, JSON.parse(init.body)]);
    assert.equal(init.headers.Authorization, 'Bearer ' + TOKEN);
    if (url === '/api/wallet-challenge') return response(201, { status: 'challenge', challengeId: 'id-1', message: c.message });
    if (url === '/api/verify-wallet') return response(200, { status: 'verified' });
    throw Error('unexpected');
  };
  const result = await proveWalletOwnership({ address: wallet.address, token: TOKEN, api: fakeWalletApi(wallet), fetcher });
  assert.equal(result.status, 'verified');
  const submitted = posted[1][1];
  assert.equal(verifySep53Signature(wallet.address, submitted.message, submitted.signature), true);
  await assert.rejects(proveWalletOwnership({ address: wallet.address, token: '', api: fakeWalletApi(wallet), fetcher }), /sesi/i);
});

test('browser flow refuses when the wallet account differs or cannot sign messages', async () => {
  const wallet = makeWallet();
  const other = makeWallet();
  await assert.rejects(signOwnershipChallenge('m', wallet.address, fakeWalletApi(other)), /no coincide/);
  await assert.rejects(signOwnershipChallenge('m', wallet.address, { ...fakeWalletApi(wallet), signMessage: undefined }), /firmar mensajes/);
  await assert.rejects(signOwnershipChallenge('m', wallet.address, fakeWalletApi(wallet, {
    async signMessage() { return { signedMessage: other.sign('m'), signerAddress: other.address }; },
  })), /otra cuenta/);
  await assert.rejects(signOwnershipChallenge('m', wallet.address, fakeWalletApi(wallet, {
    async signMessage() { return { error: { message: 'User declined' } }; },
  })), /declined/);
});
