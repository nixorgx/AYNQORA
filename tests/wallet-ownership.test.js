import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, sign as cryptoSign } from 'node:crypto';
import {
  createChallenge as rawCreateChallenge, parseChallengeMessage, evaluateChallenge, verifySep53Signature, sep53Digest, hashNonce,
  decodeStellarPublicKey, encodeStellarPublicKey, isValidStellarPublicKey, decodeSignature, CHALLENGE_TTL_MS,
  accountLabel, isWeakEd25519Key, isOwnershipKey, ISSUED_AT_TOLERANCE_MS,
} from '../api/_lib/wallet-ownership.js';
import { serverConfig, serviceHeaders, expectedDomain, DOMAIN_MISSING_MESSAGE } from '../api/_lib/server.js';
import challengeHandler from '../api/wallet-challenge.js';
import verifyHandler from '../api/verify-wallet.js';
import { normalizeSignature, proveWalletOwnership, signOwnershipChallenge, challengeSummary, signMessageProblem } from '../src/ownership.js';
import { createKitWalletApi, getActiveWalletApi, setActiveWalletApi } from '../src/wallet-kit.js';
import { i18n } from '../src/locale.js';

const USER = '12345678-1234-4234-8234-123456789012';
const OTHER_USER = '87654321-4321-4321-8321-210987654321';
const TOKEN = 'x'.repeat(40);
const SERVICE_KEY = 'sb_secret_' + 'z'.repeat(30);
const DOMAIN = 'aynqora.vercel.app';
const NOW = Date.parse('2026-12-10T12:00:00.000Z');
const PASSPHRASE = 'Test SDF Network ; September 2015';
const EMAIL = 'Owner@Example.com';
const ACCOUNT = 'owner@example.com';
const P = 2n ** 255n - 19n;
const createChallenge = opts => rawCreateChallenge({ account: ACCOUNT, ...opts });

function rawFromY(y) {
  return Buffer.from(y.toString(16).padStart(64, '0'), 'hex').reverse();
}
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

test('challenge contains domain, account, user, address, random nonce and a 5 minute expiry', () => {
  const { address } = makeWallet();
  const challenge = createChallenge({ domain: DOMAIN, userId: USER, address, now: NOW });
  assert.match(challenge.nonce, /^[a-f0-9]{64}$/);
  assert.equal(challenge.nonceHash, hashNonce(challenge.nonce));
  assert.notEqual(challenge.nonceHash, challenge.nonce);
  assert.equal(Date.parse(challenge.expiresAt) - NOW, CHALLENGE_TTL_MS);
  assert.equal(CHALLENGE_TTL_MS, 5 * 60 * 1000);
  for (const part of [DOMAIN, 'Account: ' + ACCOUNT, USER, address, challenge.nonce, challenge.expiresAt]) {
    assert.ok(challenge.message.includes(part));
  }
  const again = createChallenge({ domain: DOMAIN, userId: USER, address, now: NOW });
  assert.notEqual(again.nonce, challenge.nonce, 'nonces come from crypto.randomBytes');
  assert.deepEqual(parseChallengeMessage(challenge.message), {
    domain: DOMAIN, account: ACCOUNT, userId: USER, address, nonce: challenge.nonce,
    issuedAt: challenge.issuedAt, expiresAt: challenge.expiresAt,
  });
});

test('challenge creation rejects invalid inputs and short randomness', () => {
  const { address } = makeWallet();
  assert.throws(() => createChallenge({ domain: 'bad domain', userId: USER, address }), /invalid_domain/);
  assert.throws(() => createChallenge({ domain: DOMAIN, userId: 'nope', address }), /invalid_user/);
  assert.throws(() => createChallenge({ domain: DOMAIN, userId: USER, address: 'G' + 'A'.repeat(55) }), /invalid_address/);
  assert.throws(() => createChallenge({ domain: DOMAIN, userId: USER, address, randomBytes: () => fixedBytes(8) }), /invalid_nonce/);
  assert.throws(() => createChallenge({ domain: DOMAIN, userId: USER, address, account: 'evil\nDomain: x' }), /invalid_account/);
});

test('parser rejects tampered or non-canonical messages', () => {
  const { address } = makeWallet();
  const { message } = createChallenge({ domain: DOMAIN, userId: USER, address, now: NOW });
  assert.equal(parseChallengeMessage(message + '\n'), null);
  assert.equal(parseChallengeMessage(message.replace('Network: Stellar Testnet', 'Network: Stellar Mainnet')), null);
  assert.equal(parseChallengeMessage(message.replace('Domain: ', 'Domain:  ')), null);
  assert.equal(parseChallengeMessage(message.replace(/Nonce: [a-f0-9]+/, 'Nonce: 1234')), null);
  assert.equal(parseChallengeMessage(message.replace('Account: ' + ACCOUNT, 'Account: Bad Name')), null);
  assert.equal(parseChallengeMessage(message.replace('Account: ' + ACCOUNT + '\n', '')), null);
  assert.equal(parseChallengeMessage('x'.repeat(5000)), null);
  assert.equal(parseChallengeMessage(undefined), null);
});

test('account label uses a safe lowercase email or an id-based alias', () => {
  assert.equal(accountLabel(EMAIL, USER), ACCOUNT);
  assert.equal(accountLabel('', USER), 'account-12345678');
  assert.equal(accountLabel('weird name <x@y.z>', USER), 'account-12345678');
  assert.equal(accountLabel('a@b.c\nDomain: evil', USER), 'account-12345678');
  const { address } = makeWallet();
  const alias = createChallenge({ domain: DOMAIN, userId: USER, address, account: accountLabel(null, USER) });
  assert.equal(parseChallengeMessage(alias.message).account, 'account-12345678');
});

test('evaluateChallenge enforces owner, address, nonce, issue time, single use and expiry', () => {
  const { address } = makeWallet();
  const c = createChallenge({ domain: DOMAIN, userId: USER, address, now: NOW });
  const row = {
    user_id: USER, public_key: address, nonce_hash: c.nonceHash, created_at: new Date(NOW + 400).toISOString(),
    expires_at: c.expiresAt, used_at: null,
  };
  const ctx = { userId: USER, address, nonce: c.nonce, issuedAt: c.issuedAt, expiresAt: c.expiresAt, now: NOW + 1000 };
  assert.deepEqual(evaluateChallenge(row, ctx), { ok: true });
  assert.equal(evaluateChallenge(null, ctx).reason, 'not_found');
  assert.equal(evaluateChallenge({ ...row, user_id: OTHER_USER }, ctx).reason, 'wrong_user');
  assert.equal(evaluateChallenge({ ...row, public_key: makeWallet().address }, ctx).reason, 'wrong_address');
  assert.equal(evaluateChallenge(row, { ...ctx, nonce: 'f'.repeat(64) }).reason, 'nonce_mismatch');
  assert.equal(evaluateChallenge(row, { ...ctx, expiresAt: new Date(NOW + 10 * 60000).toISOString() }).reason, 'expiry_mismatch');
  assert.equal(evaluateChallenge({ ...row, used_at: new Date(NOW).toISOString() }, ctx).reason, 'used');
  assert.equal(evaluateChallenge(row, { ...ctx, now: NOW + CHALLENGE_TTL_MS }).reason, 'expired');
  assert.equal(evaluateChallenge(row, { ...ctx, now: NOW + CHALLENGE_TTL_MS + 1 }).reason, 'expired');
  // L2: Issued At must match the database created_at within the tolerance.
  const late = new Date(NOW + ISSUED_AT_TOLERANCE_MS + 1).toISOString();
  assert.equal(evaluateChallenge({ ...row, created_at: late }, ctx).reason, 'issued_mismatch');
  assert.equal(evaluateChallenge({ ...row, created_at: null }, ctx).reason, 'issued_mismatch');
  assert.equal(evaluateChallenge({ ...row, created_at: new Date(NOW - ISSUED_AT_TOLERANCE_MS).toISOString() }, ctx).ok, true);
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

test('only canonical signature encodings are accepted (base64 round-trip, lowercase hex)', () => {
  const bytes = Buffer.from(Array.from({ length: 64 }, (_, i) => (i * 37 + 250) % 256));
  const signature = bytes.toString('base64');
  assert.equal(signature.length, 88);
  assert.match(signature, /[+/]/, 'fixture exercises the non url-safe alphabet');
  assert.ok(decodeSignature(signature));
  assert.equal(decodeSignature(signature.slice(0, 86)), null, 'unpadded');
  assert.equal(decodeSignature(bytes.toString('base64url') + '=='), null, 'url-safe alphabet');
  assert.equal(decodeSignature(' ' + signature), null, 'whitespace');
  assert.equal(decodeSignature(bytes.toString('hex').toUpperCase()), null, 'uppercase hex');
  assert.equal(decodeSignature(bytes), null, 'non-string');
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  const malleable = signature.slice(0, 85) + alphabet[alphabet.indexOf(signature[85]) ^ 1] + '==';
  assert.deepEqual(Buffer.from(malleable, 'base64'), bytes, 'Node decodes both to the same bytes');
  assert.equal(decodeSignature(malleable), null, 'non-zero padding bits');

  const wallet = makeWallet();
  const { message } = createChallenge({ domain: DOMAIN, userId: USER, address: wallet.address, now: NOW });
  const real = wallet.sign(message);
  const realMalleable = real.slice(0, 85) + alphabet[alphabet.indexOf(real[85]) ^ 1] + '==';
  assert.equal(verifySep53Signature(wallet.address, message, real), true);
  assert.equal(verifySep53Signature(wallet.address, message, realMalleable), false);
});

test('small-order public keys (identity and torsion points) are rejected', () => {
  for (const raw of [rawFromY(1n), rawFromY(0n), rawFromY(P - 1n)]) {
    assert.equal(isWeakEd25519Key(raw), true);
    const address = encodeStellarPublicKey(raw);
    assert.equal(isValidStellarPublicKey(address), true, 'the StrKey itself is well formed');
    assert.equal(isOwnershipKey(address), false);
    assert.equal(verifySep53Signature(address, 'm', Buffer.alloc(64).toString('base64')), false);
  }
  assert.equal(isWeakEd25519Key(rawFromY(P + 1n)), true, 'non-canonical y >= p');
  for (let i = 0; i < 5; i++) assert.equal(isOwnershipKey(makeWallet().address), true);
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

test('production requires AYNQORA_APP_DOMAIN; preview and dev fall back to the host', () => {
  assert.equal(expectedDomain({ headers: { host: DOMAIN } }, { VERCEL_ENV: 'production' }), '');
  assert.equal(expectedDomain({ headers: { host: DOMAIN } }, { VERCEL_ENV: 'production', AYNQORA_APP_DOMAIN: DOMAIN }), DOMAIN);
  assert.equal(expectedDomain({ headers: { host: 'x.vercel.app' } }, { VERCEL_ENV: 'preview' }), 'x.vercel.app');
  assert.equal(expectedDomain({ headers: { host: 'localhost:3000' } }, {}), 'localhost:3000');
});

// ---------- endpoints ----------

async function run(handler, { body, auth = 'Bearer ' + TOKEN, origin = 'https://' + DOMAIN, method = 'POST', fetcher, serviceKey = SERVICE_KEY, env = {} } = {}) {
  const saved = { ...process.env };
  const oldFetch = globalThis.fetch;
  process.env.SUPABASE_URL = 'https://valid-project.supabase.co';
  process.env.SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_abcdefghijklmnopqrstuvwxyz';
  if (serviceKey) process.env.SUPABASE_SERVICE_ROLE_KEY = serviceKey; else delete process.env.SUPABASE_SERVICE_ROLE_KEY;
  delete process.env.AYNQORA_APP_DOMAIN;
  delete process.env.VERCEL_ENV;
  Object.assign(process.env, env);
  const inner = fetcher || (async () => { throw Error('Unexpected fetch'); });
  globalThis.fetch = async (url, options = {}) => {
    assert.equal(options.redirect, 'error', 'every upstream call refuses redirects');
    return inner(url, options);
  };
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

test('wallet-challenge rejects without session, bad method, foreign origin, weak key or missing config, before any fetch', async () => {
  const { address } = makeWallet();
  let calls = 0;
  const fetcher = async () => { calls++; return response(200); };
  assert.equal((await run(challengeHandler, { body: { address }, auth: '', fetcher })).statusCode, 401);
  assert.equal((await run(challengeHandler, { body: { address }, method: 'GET', fetcher })).statusCode, 405);
  assert.equal((await run(challengeHandler, { body: { address }, origin: 'https://attacker.invalid', fetcher })).statusCode, 403);
  assert.equal((await run(challengeHandler, { body: { address: 'G' + 'A'.repeat(55) }, fetcher })).statusCode, 400);
  assert.equal((await run(challengeHandler, { body: { address: encodeStellarPublicKey(rawFromY(1n)) }, fetcher })).statusCode, 400);
  assert.equal((await run(challengeHandler, { body: { address }, serviceKey: '', fetcher })).statusCode, 503);
  const prodNoDomain = await run(challengeHandler, { body: { address }, env: { VERCEL_ENV: 'production' }, fetcher });
  assert.equal(prodNoDomain.statusCode, 503);
  assert.equal(prodNoDomain.body.message, DOMAIN_MISSING_MESSAGE);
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
    if (url.includes('/rest/v1/ayn_businesses')) { assert.equal(options.headers.Authorization, 'Bearer ' + TOKEN); return response(200, []); }
    throw Error('should not create a challenge');
  }});
  assert.equal(unlinked.statusCode, 403);
});

function challengeFetcher({ claims = [], insert } = {}) {
  return async (url, options = {}) => {
    if (url.includes('/auth/v1/user')) return response(200, { id: USER, email: EMAIL });
    if (url.includes('/rest/v1/ayn_wallets') && url.includes('user_id=neq.')) {
      assert.equal(options.headers.apikey, SERVICE_KEY);
      assert.match(url, /verified_at=not\.is\.null/);
      return response(200, claims);
    }
    if (url.includes('/rest/v1/ayn_wallets')) return response(200, [{ id: 'w', verified_at: null }]);
    if (url.includes('/rest/v1/ayn_businesses')) {
      assert.equal(options.headers.apikey, SERVICE_KEY);
      return response(200, []);
    }
    if (url.includes('/rest/v1/ayn_wallet_challenges') && options.method === 'POST') return insert(url, options);
    throw Error('Unexpected fetch ' + url);
  };
}

test('wallet-challenge stores only the nonce hash with the service key and includes the account line', async () => {
  const { address } = makeWallet();
  let stored;
  const res = await run(challengeHandler, { body: { address }, fetcher: challengeFetcher({ insert: async (url, options) => {
    assert.equal(options.headers.apikey, SERVICE_KEY);
    stored = JSON.parse(options.body);
    return response(201);
  }})});
  assert.equal(res.statusCode, 201);
  const parsed = parseChallengeMessage(res.body.message);
  assert.equal(parsed.domain, DOMAIN);
  assert.equal(parsed.account, ACCOUNT);
  assert.equal(parsed.userId, USER);
  assert.equal(parsed.address, address);
  assert.equal(stored.id, res.body.challengeId);
  assert.equal(stored.nonce_hash, hashNonce(parsed.nonce));
  assert.equal(JSON.stringify(stored).includes(parsed.nonce), false, 'plain nonce is never stored');
  assert.equal('created_at' in stored, false, 'created_at comes from the database');
  assert.equal(stored.expires_at, res.body.expiresAt);
});

test('wallet-challenge maps the database rate-limit trigger to 429 and other insert errors to 502', async () => {
  const { address } = makeWallet();
  const limited = await run(challengeHandler, { body: { address }, fetcher: challengeFetcher({
    insert: async () => response(400, { code: 'P0001', message: 'ayn_challenge_rate_limited' }),
  })});
  assert.equal(limited.statusCode, 429);
  const broken = await run(challengeHandler, { body: { address }, fetcher: challengeFetcher({
    insert: async () => response(500, { message: 'boom' }),
  })});
  assert.equal(broken.statusCode, 502);
});

test('wallet-challenge refuses an address already verified by another account', async () => {
  const { address } = makeWallet();
  const res = await run(challengeHandler, { body: { address }, fetcher: challengeFetcher({
    claims: [{ id: 'other' }], insert: async () => { throw Error('must not create a challenge'); },
  })});
  assert.equal(res.statusCode, 409);
  assert.match(res.body.message, /otra cuenta/);
});


test('wallet-challenge accepts a linked Business wallet without creating a personal wallet row', async () => {
  const { address } = makeWallet();
  const calls = [];
  const fetcher = async (url, options = {}) => {
    calls.push(url);
    if (url.includes('/auth/v1/user')) return response(200, { id: USER, email: EMAIL });
    if (url.includes('/rest/v1/ayn_wallets') && url.includes('user_id=eq.')) return response(200, []);
    if (url.includes('/rest/v1/ayn_businesses') && url.includes('user_id=eq.')) {
      assert.equal(options.headers.Authorization, 'Bearer ' + TOKEN);
      return response(200, [{ id: 'merchant', verified_at: null }]);
    }
    if (url.includes('/rest/v1/ayn_wallets') && url.includes('user_id=neq.')) return response(200, []);
    if (url.includes('/rest/v1/ayn_businesses') && url.includes('user_id=neq.')) return response(200, []);
    if (url.includes('/rest/v1/ayn_wallet_challenges') && options.method === 'POST') return response(201);
    throw Error('Unexpected fetch '+url);
  };
  const result = await run(challengeHandler, { body: { address }, fetcher });
  assert.equal(result.statusCode, 201);
  assert.equal(result.body.status, 'challenge');
  assert.ok(calls.some(url => url.includes('/rest/v1/ayn_businesses')));
});

function verifyFixture({ used = false, expired = false, signWith, consumeRows = 1, markStatus = 200 } = {}) {
  const wallet = makeWallet();
  const now = Date.now();
  const c = createChallenge({ domain: DOMAIN, userId: USER, address: wallet.address, now: expired ? now - 10 * 60000 : now });
  const id = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
  const row = {
    id, user_id: USER, public_key: wallet.address, nonce_hash: c.nonceHash, created_at: c.issuedAt,
    expires_at: c.expiresAt, used_at: used ? new Date().toISOString() : null,
  };
  const calls = { consume: 0, mark: 0 };
  const fetcher = async (url, options = {}) => {
    if (url.includes('/auth/v1/user')) return response(200, { id: USER, email: EMAIL });
    if (url.includes('/rest/v1/ayn_wallet_challenges') && !options.method) return response(200, [row]);
    if (url.includes('/rest/v1/ayn_wallet_challenges') && options.method === 'PATCH') {
      calls.consume++;
      assert.match(url, /used_at=is\.null/);
      assert.equal(options.headers.apikey, SERVICE_KEY);
      return response(200, Array.from({ length: consumeRows }, () => row));
    }
    if (url.includes('/rest/v1/rpc/ayn_record_wallet_ownership') && options.method === 'POST') {
      calls.mark++;
      assert.equal(options.headers.apikey, SERVICE_KEY);
      assert.deepEqual(JSON.parse(options.body), { p_user_id: USER, p_address: wallet.address });
      return response(200, markStatus === 409 ? 'claimed' : 'personal');
    }
    throw Error('Unexpected fetch ' + url);
  };
  const signature = (signWith || wallet).sign(c.message);
  return { body: { challengeId: id, address: wallet.address, message: c.message, signature }, fetcher, calls, wallet };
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

test('verify-wallet returns a clear 409 when another account verified the address first (unique index race)', async () => {
  const f = verifyFixture({ markStatus: 409 });
  const res = await run(verifyHandler, f);
  assert.equal(res.statusCode, 409);
  assert.match(res.body.message, /ya esta verificada en otra cuenta/);
  assert.deepEqual(f.calls, { consume: 1, mark: 1 });
});

test('verify-wallet rejects a challenge whose account line differs from the session email', async () => {
  const f = verifyFixture();
  const forged = rawCreateChallenge({ domain: DOMAIN, account: 'victim@example.com', userId: USER, address: f.body.address });
  const res = await run(verifyHandler, { ...f, body: { ...f.body, message: forged.message, signature: f.wallet.sign(forged.message) } });
  assert.equal(res.statusCode, 400);
  assert.deepEqual(f.calls, { consume: 0, mark: 0 });
});

test('verify-wallet rejects missing session, other users, other domains and production without pinned domain', async () => {
  const f = verifyFixture();
  assert.equal((await run(verifyHandler, { ...f, auth: '' })).statusCode, 401);
  const other = await run(verifyHandler, { ...f, fetcher: async (url, options) => {
    if (url.includes('/auth/v1/user')) return response(200, { id: OTHER_USER, email: EMAIL });
    return f.fetcher(url, options);
  }});
  assert.equal(other.statusCode, 400);
  const foreign = createChallenge({ domain: 'phish.example', userId: USER, address: f.body.address, now: Date.now() });
  const wrongDomain = await run(verifyHandler, { ...f, body: { ...f.body, message: foreign.message } });
  assert.equal(wrongDomain.statusCode, 400);
  const prod = await run(verifyHandler, { ...f, env: { VERCEL_ENV: 'production' } });
  assert.equal(prod.statusCode, 503);
  assert.equal(prod.body.message, DOMAIN_MISSING_MESSAGE);
  const prodPinned = await run(verifyHandler, { ...f, env: { VERCEL_ENV: 'production', AYNQORA_APP_DOMAIN: DOMAIN } });
  assert.equal(prodPinned.statusCode, 200);
  assert.deepEqual(f.calls, { consume: 1, mark: 1 });
});

// ---------- browser client ----------

test('normalizeSignature converts every wallet shape to canonical padded base64', () => {
  const bytes = Buffer.from(Array.from({ length: 64 }, (_, i) => (i * 37 + 250) % 256));
  const b64 = bytes.toString('base64');
  assert.equal(normalizeSignature(b64), b64);
  assert.equal(normalizeSignature(b64.slice(0, 86)), b64);
  assert.equal(normalizeSignature(bytes.toString('base64url')), b64);
  assert.equal(normalizeSignature(bytes.toString('hex')), b64);
  assert.equal(normalizeSignature(bytes.toString('hex').toUpperCase()), b64);
  assert.equal(normalizeSignature({ type: 'Buffer', data: [...bytes] }), b64);
  assert.equal(normalizeSignature(new Uint8Array(bytes)), b64);
  assert.ok(decodeSignature(normalizeSignature(bytes.toString('base64url'))));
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
  const result = await proveWalletOwnership({ address: wallet.address, token: TOKEN, api: fakeWalletApi(wallet), fetcher, expectedDomain: DOMAIN });
  assert.equal(result.status, 'verified');
  const submitted = posted[1][1];
  assert.equal(verifySep53Signature(wallet.address, submitted.message, submitted.signature), true);
  assert.deepEqual(challengeSummary(c.message), { domain: DOMAIN, account: ACCOUNT, address: wallet.address });
  await assert.rejects(proveWalletOwnership({ address: wallet.address, token: '', api: fakeWalletApi(wallet), fetcher }), /sesi/i);
});

test('browser flow refuses to sign a challenge for another domain or address', async () => {
  const wallet = makeWallet();
  let signed = 0;
  const api = fakeWalletApi(wallet, { async signMessage() { signed++; return {}; } });
  const serve = message => async () => response(201, { status: 'challenge', challengeId: 'id-1', message });
  const foreign = createChallenge({ domain: 'phish.example', userId: USER, address: wallet.address, now: NOW });
  await assert.rejects(
    proveWalletOwnership({ address: wallet.address, token: TOKEN, api, fetcher: serve(foreign.message), expectedDomain: DOMAIN }),
    /otro dominio/,
  );
  const otherAddress = createChallenge({ domain: DOMAIN, userId: USER, address: makeWallet().address, now: NOW });
  await assert.rejects(
    proveWalletOwnership({ address: wallet.address, token: TOKEN, api, fetcher: serve(otherAddress.message), expectedDomain: DOMAIN }),
    /no corresponde/,
  );
  assert.equal(signed, 0);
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

// ---------- Wallet Kit adapter (the active wallet, not globalThis.freighterApi) ----------

function kitFor(wallet, { productId = 'varial', productName = 'Varial', signMessage } = {}) {
  const calls = [];
  const kit = {
    selectedModule: { productId, productName },
    authModal: async () => ({ address: wallet.address }),
    fetchAddress: async () => ({ address: wallet.address }),
    getNetwork: async () => ({ network: 'TESTNET', networkPassphrase: PASSPHRASE }),
    signMessage: signMessage || (async (message, opts) => { calls.push(opts); return { signedMessage: wallet.sign(message), signerAddress: wallet.address }; }),
  };
  return { kit, calls };
}

test('ownership is proven with the active Wallet Kit wallet through its signMessage adapter', async () => {
  const wallet = makeWallet();
  const { kit, calls } = kitFor(wallet);
  const api = createKitWalletApi(kit);
  await api.connect();
  assert.equal(api.supportsSignMessage, true);
  assert.equal(signMessageProblem(api), '');
  const c = createChallenge({ domain: DOMAIN, userId: USER, address: wallet.address, now: NOW });
  const posted = [];
  const fetcher = async (url, init) => {
    posted.push([url, JSON.parse(init.body)]);
    return url === '/api/wallet-challenge' ? response(201, { status: 'challenge', challengeId: 'id-1', message: c.message }) : response(200, { status: 'verified' });
  };
  const globalBefore = globalThis.freighterApi;
  globalThis.freighterApi = undefined; // proves the extension global is not what signs
  setActiveWalletApi(api);
  try {
    const result = await proveWalletOwnership({ address: wallet.address, token: TOKEN, fetcher, expectedDomain: DOMAIN });
    assert.equal(result.status, 'verified');
  } finally { setActiveWalletApi(null); globalThis.freighterApi = globalBefore; }
  assert.deepEqual(calls, [{ networkPassphrase: PASSPHRASE, address: wallet.address }]);
  assert.equal(verifySep53Signature(wallet.address, posted[1][1].message, posted[1][1].signature), true);
});

test('the kit adapter accepts the plain string signature that LOBSTR returns', async () => {
  const wallet = makeWallet();
  const { kit } = kitFor(wallet, { productId: 'lobstr', productName: 'LOBSTR', signMessage: async message => wallet.sign(message) });
  const api = createKitWalletApi(kit);
  await api.connect();
  const signature = await signOwnershipChallenge('hello', wallet.address, api);
  assert.equal(verifySep53Signature(wallet.address, 'hello', signature), true);
});

test('wallets that cannot sign messages are detected before offering the verification, with a clear message', async () => {
  const wallet = makeWallet();
  for (const [productId, productName] of [['albedo', 'Albedo'], ['xbull', 'xBull']]) {
    const { kit } = kitFor(wallet, { productId, productName });
    const api = createKitWalletApi(kit);
    await api.connect();
    assert.equal(api.supportsSignMessage, false);
    assert.equal(api.walletName, productName);
    const problem = signMessageProblem(api);
    assert.match(problem, new RegExp(`La billetera ${productName} no permite firmar mensajes`));
    assert.ok(!/Actualiza Varial/.test(problem), 'not the misleading "update Varial" message');
    assert.notEqual(i18n(problem, 'en'), problem, 'translated');
    await assert.rejects(signOwnershipChallenge('m', wallet.address, api), /no permite firmar mensajes/);
  }
  assert.equal(signMessageProblem(null), '', 'no wallet yet: the flow connects one first');
  assert.match(signMessageProblem({ requestAccess() {} }), /Actualiza Varial/, 'legacy extension without signMessage keeps its own hint');
});

test('a wallet whose module rejects signMessage at call time (code -3, WalletConnect peers) gets the same clear message', async () => {
  const wallet = makeWallet();
  const { kit } = kitFor(wallet, { productId: 'wallet_connect', productName: 'WalletConnect', signMessage: async () => { throw { code: -3, message: 'Method not supported' }; } });
  const api = createKitWalletApi(kit);
  await api.connect();
  assert.equal(api.supportsSignMessage, true);
  await assert.rejects(signOwnershipChallenge('m', wallet.address, api), /La billetera WalletConnect no permite firmar mensajes/);
  const declined = kitFor(wallet, { signMessage: async () => { throw { message: 'User declined' }; } });
  const declinedApi = createKitWalletApi(declined.kit);
  await declinedApi.connect();
  await assert.rejects(signOwnershipChallenge('m', wallet.address, declinedApi), /User declined/);
});

test('the active wallet api falls back to the extension only when no kit wallet is active', () => {
  setActiveWalletApi(null);
  const before = globalThis.freighterApi;
  globalThis.freighterApi = { legacy: true };
  try {
    assert.deepEqual(getActiveWalletApi(), { legacy: true });
    const kitApi = { kind: 'wallet-kit' };
    setActiveWalletApi(kitApi);
    assert.equal(getActiveWalletApi(), kitApi);
  } finally { setActiveWalletApi(null); globalThis.freighterApi = before; }
});
