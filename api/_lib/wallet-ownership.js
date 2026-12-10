// Pure wallet-ownership logic shared by /api/wallet-challenge and /api/verify-wallet.
// Files under api/_lib are not deployed as Vercel Functions (underscore prefix).
//
// Signature format: SEP-53 "Sign and Verify Messages", which is what
// Freighter/Varial `signMessage` and Stellar Wallets Kit produce:
//   signature = ed25519_sign(secret, sha256("Stellar Signed Message:\n" + message))
// The wallet returns the 64-byte signature (base64 string in current versions;
// older Freighter builds returned a Buffer, normalized to base64 by the client).
// Verification uses node:crypto ed25519 so the backend needs no new dependency.
import { createHash, createPublicKey, verify as cryptoVerify, randomBytes as cryptoRandomBytes } from 'node:crypto';

export const CHALLENGE_TTL_MS = 5 * 60 * 1000;
export const CHALLENGE_RATE_WINDOW_MS = 5 * 60 * 1000;
export const CHALLENGE_RATE_LIMIT = 5;
export const MAX_MESSAGE_LENGTH = 1024;
export const SEP53_PREFIX = 'Stellar Signed Message:\n';

const ADDRESS_PATTERN = /^G[A-Z2-7]{55}$/;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NONCE_PATTERN = /^[a-f0-9]{64}$/;
const DOMAIN_PATTERN = /^[a-z0-9](?:[a-z0-9.-]{0,251}[a-z0-9])?(?::\d{1,5})?$/;
const ISO_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const ED25519_PUBLIC_VERSION = 6 << 3;
const ED25519_SPKI_PREFIX = Buffer.from('302a300506032b6570032100', 'hex');
const HEADER = 'AYNQORA wallet ownership proof';
const FOOTER = 'Signing proves control of this address. It does not authorize any payment or transaction.';

export function isUuid(value) { return UUID_PATTERN.test(String(value || '')); }

function crc16xmodem(bytes) {
  let crc = 0;
  for (const byte of bytes) {
    crc ^= byte << 8;
    for (let i = 0; i < 8; i++) crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
  }
  return crc;
}

/** Decodes a Stellar G... StrKey into its 32 raw ed25519 bytes, or null when invalid (checksum included). */
export function decodeStellarPublicKey(address) {
  const text = String(address || '');
  if (!ADDRESS_PATTERN.test(text)) return null;
  let bits = 0, value = 0;
  const out = [];
  for (const char of text) {
    value = (value << 5) | BASE32.indexOf(char);
    bits += 5;
    if (bits >= 8) { out.push((value >>> (bits - 8)) & 0xff); bits -= 8; }
  }
  if (out.length !== 35 || (value & ((1 << bits) - 1)) !== 0) return null;
  const bytes = Buffer.from(out);
  if (bytes[0] !== ED25519_PUBLIC_VERSION) return null;
  const expected = crc16xmodem(bytes.subarray(0, 33));
  if (bytes.readUInt16LE(33) !== expected) return null;
  return bytes.subarray(1, 33);
}

/** Encodes 32 raw ed25519 bytes as a Stellar G... StrKey. */
export function encodeStellarPublicKey(raw) {
  const key = Buffer.from(raw);
  if (key.length !== 32) throw new Error('Invalid ed25519 public key length.');
  const body = Buffer.concat([Buffer.from([ED25519_PUBLIC_VERSION]), key]);
  const checksum = Buffer.alloc(2);
  checksum.writeUInt16LE(crc16xmodem(body));
  const bytes = Buffer.concat([body, checksum]);
  let bits = 0, value = 0, text = '';
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) { text += BASE32[(value >>> (bits - 5)) & 31]; bits -= 5; }
  }
  if (bits > 0) text += BASE32[(value << (5 - bits)) & 31];
  return text;
}

export function isValidStellarPublicKey(address) { return decodeStellarPublicKey(address) !== null; }

export function hashNonce(nonce) { return createHash('sha256').update(String(nonce), 'utf8').digest('hex'); }

export function normalizeDomain(value) {
  const domain = String(value || '').trim().toLowerCase();
  return DOMAIN_PATTERN.test(domain) ? domain : '';
}

export function buildChallengeMessage({ domain, userId, address, nonce, issuedAt, expiresAt }) {
  return [
    HEADER,
    `Domain: ${domain}`,
    `User: ${userId}`,
    `Address: ${address}`,
    'Network: Stellar Testnet',
    `Nonce: ${nonce}`,
    `Issued At: ${issuedAt}`,
    `Expires At: ${expiresAt}`,
    FOOTER,
  ].join('\n');
}

/** Strictly parses a challenge message; returns null unless it is byte-identical to its canonical form. */
export function parseChallengeMessage(message) {
  const text = String(message ?? '');
  if (!text || text.length > MAX_MESSAGE_LENGTH) return null;
  const lines = text.split('\n');
  if (lines.length !== 9 || lines[0] !== HEADER || lines[8] !== FOOTER || lines[4] !== 'Network: Stellar Testnet') return null;
  const field = (line, label) => (line.startsWith(label + ': ') ? line.slice(label.length + 2) : null);
  const parsed = {
    domain: field(lines[1], 'Domain'),
    userId: field(lines[2], 'User'),
    address: field(lines[3], 'Address'),
    nonce: field(lines[5], 'Nonce'),
    issuedAt: field(lines[6], 'Issued At'),
    expiresAt: field(lines[7], 'Expires At'),
  };
  if (!parsed.domain || normalizeDomain(parsed.domain) !== parsed.domain) return null;
  if (!isUuid(parsed.userId) || !ADDRESS_PATTERN.test(parsed.address || '') || !NONCE_PATTERN.test(parsed.nonce || '')) return null;
  if (!ISO_PATTERN.test(parsed.issuedAt || '') || !ISO_PATTERN.test(parsed.expiresAt || '')) return null;
  if (buildChallengeMessage(parsed) !== text) return null;
  return parsed;
}

/** Creates a fresh challenge. Only nonceHash is persisted; the nonce travels inside the signed message. */
export function createChallenge({ domain, userId, address, now = Date.now(), randomBytes = cryptoRandomBytes, ttlMs = CHALLENGE_TTL_MS }) {
  const cleanDomain = normalizeDomain(domain);
  if (!cleanDomain) throw new Error('invalid_domain');
  if (!isUuid(userId)) throw new Error('invalid_user');
  if (!isValidStellarPublicKey(address)) throw new Error('invalid_address');
  const nonceBytes = randomBytes(32);
  if (!nonceBytes || nonceBytes.length !== 32) throw new Error('invalid_nonce');
  const nonce = Buffer.from(nonceBytes).toString('hex');
  const issuedAt = new Date(now).toISOString();
  const expiresAt = new Date(now + ttlMs).toISOString();
  const message = buildChallengeMessage({ domain: cleanDomain, userId, address, nonce, issuedAt, expiresAt });
  return { nonce, nonceHash: hashNonce(nonce), issuedAt, expiresAt, message };
}

/**
 * Checks a stored challenge row against the parsed message and the caller.
 * Returns { ok: true } or { ok: false, reason } with reason in:
 * not_found | wrong_user | wrong_address | nonce_mismatch | expiry_mismatch | used | expired
 */
export function evaluateChallenge(record, { userId, address, nonce, expiresAt, now = Date.now() }) {
  if (!record || typeof record !== 'object') return { ok: false, reason: 'not_found' };
  if (record.user_id !== userId) return { ok: false, reason: 'wrong_user' };
  if (record.public_key !== address) return { ok: false, reason: 'wrong_address' };
  if (typeof record.nonce_hash !== 'string' || record.nonce_hash !== hashNonce(nonce)) return { ok: false, reason: 'nonce_mismatch' };
  const storedExpiry = Date.parse(record.expires_at);
  if (!Number.isFinite(storedExpiry) || storedExpiry !== Date.parse(expiresAt)) return { ok: false, reason: 'expiry_mismatch' };
  if (record.used_at) return { ok: false, reason: 'used' };
  if (storedExpiry <= now) return { ok: false, reason: 'expired' };
  return { ok: true };
}

export function sep53Digest(message) {
  return createHash('sha256').update(Buffer.concat([Buffer.from(SEP53_PREFIX, 'utf8'), Buffer.from(String(message), 'utf8')])).digest();
}

/** Decodes a 64-byte ed25519 signature given as base64 (standard or url-safe) or 128 hex chars. */
export function decodeSignature(signature) {
  const text = String(signature ?? '').trim();
  if (/^[a-f0-9]{128}$/i.test(text)) return Buffer.from(text, 'hex');
  if (!/^[A-Za-z0-9+/_-]{86}(?:==)?$/.test(text)) return null;
  const bytes = Buffer.from(text.replace(/-/g, '+').replace(/_/g, '/'), 'base64');
  return bytes.length === 64 ? bytes : null;
}

/** Verifies a SEP-53 signature of `message` by `address`. Never throws. */
export function verifySep53Signature(address, message, signature) {
  try {
    const raw = decodeStellarPublicKey(address);
    const sig = decodeSignature(signature);
    if (!raw || !sig) return false;
    const key = createPublicKey({ key: Buffer.concat([ED25519_SPKI_PREFIX, raw]), format: 'der', type: 'spki' });
    return cryptoVerify(null, sep53Digest(message), key, sig);
  } catch {
    return false;
  }
}
