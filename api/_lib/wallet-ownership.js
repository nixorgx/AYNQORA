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
export const ISSUED_AT_TOLERANCE_MS = 60 * 1000;

const ADDRESS_PATTERN = /^G[A-Z2-7]{55}$/;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NONCE_PATTERN = /^[a-f0-9]{64}$/;
const DOMAIN_PATTERN = /^[a-z0-9](?:[a-z0-9.-]{0,251}[a-z0-9])?(?::\d{1,5})?$/;
const ISO_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const EMAIL_LABEL_PATTERN = /^[a-z0-9._%+-]{1,64}@[a-z0-9.-]{1,190}$/;
const ALIAS_LABEL_PATTERN = /^account-[0-9a-f]{8}$/;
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

/** Valid G... key that is also usable as a signer (not a small-order point). */
export function isOwnershipKey(address) {
  const raw = decodeStellarPublicKey(address);
  return raw !== null && !isWeakEd25519Key(raw);
}

export function hashNonce(nonce) { return createHash('sha256').update(String(nonce), 'utf8').digest('hex'); }

export function normalizeDomain(value) {
  const domain = String(value || '').trim().toLowerCase();
  return DOMAIN_PATTERN.test(domain) ? domain : '';
}

/**
 * Human-readable account line shown by the wallet before signing (anti-phishing).
 * Uses the lowercase email when it fits a conservative charset; otherwise a short alias from the user id.
 */
export function accountLabel(email, userId) {
  const clean = String(email || '').trim().toLowerCase();
  if (EMAIL_LABEL_PATTERN.test(clean)) return clean;
  return 'account-' + String(userId || '').replace(/-/g, '').slice(0, 8).toLowerCase();
}

function isAccountLabel(value) {
  const text = String(value || '');
  return EMAIL_LABEL_PATTERN.test(text) || ALIAS_LABEL_PATTERN.test(text);
}

export function buildChallengeMessage({ domain, account, userId, address, nonce, issuedAt, expiresAt }) {
  return [
    HEADER,
    `Domain: ${domain}`,
    `Account: ${account}`,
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
  if (lines.length !== 10 || lines[0] !== HEADER || lines[9] !== FOOTER || lines[5] !== 'Network: Stellar Testnet') return null;
  const field = (line, label) => (line.startsWith(label + ': ') ? line.slice(label.length + 2) : null);
  const parsed = {
    domain: field(lines[1], 'Domain'),
    account: field(lines[2], 'Account'),
    userId: field(lines[3], 'User'),
    address: field(lines[4], 'Address'),
    nonce: field(lines[6], 'Nonce'),
    issuedAt: field(lines[7], 'Issued At'),
    expiresAt: field(lines[8], 'Expires At'),
  };
  if (!parsed.domain || normalizeDomain(parsed.domain) !== parsed.domain) return null;
  if (!isAccountLabel(parsed.account)) return null;
  if (!isUuid(parsed.userId) || !ADDRESS_PATTERN.test(parsed.address || '') || !NONCE_PATTERN.test(parsed.nonce || '')) return null;
  if (!ISO_PATTERN.test(parsed.issuedAt || '') || !ISO_PATTERN.test(parsed.expiresAt || '')) return null;
  if (buildChallengeMessage(parsed) !== text) return null;
  return parsed;
}

/** Creates a fresh challenge. Only nonceHash is persisted; the nonce travels inside the signed message. */
export function createChallenge({ domain, account, userId, address, now = Date.now(), randomBytes = cryptoRandomBytes, ttlMs = CHALLENGE_TTL_MS }) {
  const cleanDomain = normalizeDomain(domain);
  if (!cleanDomain) throw new Error('invalid_domain');
  if (!isUuid(userId)) throw new Error('invalid_user');
  if (!isAccountLabel(account)) throw new Error('invalid_account');
  if (!isValidStellarPublicKey(address)) throw new Error('invalid_address');
  const nonceBytes = randomBytes(32);
  if (!nonceBytes || nonceBytes.length !== 32) throw new Error('invalid_nonce');
  const nonce = Buffer.from(nonceBytes).toString('hex');
  const issuedAt = new Date(now).toISOString();
  const expiresAt = new Date(now + ttlMs).toISOString();
  const message = buildChallengeMessage({ domain: cleanDomain, account, userId, address, nonce, issuedAt, expiresAt });
  return { nonce, nonceHash: hashNonce(nonce), issuedAt, expiresAt, message };
}

/**
 * Checks a stored challenge row against the parsed message and the caller.
 * Returns { ok: true } or { ok: false, reason } with reason in:
 * not_found | wrong_user | wrong_address | nonce_mismatch | expiry_mismatch | issued_mismatch | used | expired
 */
export function evaluateChallenge(record, { userId, address, nonce, issuedAt, expiresAt, now = Date.now() }) {
  if (!record || typeof record !== 'object') return { ok: false, reason: 'not_found' };
  if (record.user_id !== userId) return { ok: false, reason: 'wrong_user' };
  if (record.public_key !== address) return { ok: false, reason: 'wrong_address' };
  if (typeof record.nonce_hash !== 'string' || record.nonce_hash !== hashNonce(nonce)) return { ok: false, reason: 'nonce_mismatch' };
  const storedExpiry = Date.parse(record.expires_at);
  if (!Number.isFinite(storedExpiry) || storedExpiry !== Date.parse(expiresAt)) return { ok: false, reason: 'expiry_mismatch' };
  // created_at is set by the database (default now()); issuedAt comes from the server clock.
  const storedCreated = Date.parse(record.created_at);
  const claimedIssued = Date.parse(issuedAt);
  if (!Number.isFinite(storedCreated) || !Number.isFinite(claimedIssued) ||
      Math.abs(storedCreated - claimedIssued) > ISSUED_AT_TOLERANCE_MS) return { ok: false, reason: 'issued_mismatch' };
  if (record.used_at) return { ok: false, reason: 'used' };
  if (storedExpiry <= now) return { ok: false, reason: 'expired' };
  return { ok: true };
}

export function sep53Digest(message) {
  return createHash('sha256').update(Buffer.concat([Buffer.from(SEP53_PREFIX, 'utf8'), Buffer.from(String(message), 'utf8')])).digest();
}

/**
 * Decodes a 64-byte ed25519 signature. Only canonical encodings are accepted:
 * padded standard base64 that round-trips exactly, or 128 lowercase hex chars.
 */
export function decodeSignature(signature) {
  if (typeof signature !== 'string') return null;
  if (/^[a-f0-9]{128}$/.test(signature)) return Buffer.from(signature, 'hex');
  if (!/^[A-Za-z0-9+/]{86}==$/.test(signature)) return null;
  const bytes = Buffer.from(signature, 'base64');
  if (bytes.length !== 64 || bytes.toString('base64') !== signature) return null;
  return bytes;
}

// ---- Small-order public key rejection (identity and the 8-torsion subgroup) ----
const P = 2n ** 255n - 19n;
const modP = n => ((n % P) + P) % P;
function powMod(base, exp) {
  let result = 1n, b = modP(base), e = exp;
  while (e > 0n) { if (e & 1n) result = (result * b) % P; b = (b * b) % P; e >>= 1n; }
  return result;
}
const inv = n => powMod(n, P - 2n);
const D = modP(-121665n * inv(121666n));
const SQRT_M1 = powMod(2n, (P - 1n) / 4n);

/** Decompresses an ed25519 point; returns null for invalid or non-canonical encodings. */
function decodePoint(raw) {
  const bytes = Buffer.from(raw);
  if (bytes.length !== 32) return null;
  const sign = bytes[31] >> 7;
  const copy = Buffer.from(bytes); copy[31] &= 0x7f;
  const y = BigInt('0x' + Buffer.from(copy).reverse().toString('hex'));
  if (y >= P) return null;
  const y2 = (y * y) % P;
  const u = modP(y2 - 1n), v = modP(D * y2 + 1n);
  let x = (u * powMod(v, 3n) % P) * powMod(u * powMod(v, 7n), (P - 5n) / 8n) % P;
  const vx2 = (v * x % P) * x % P;
  if (vx2 === modP(-u)) x = (x * SQRT_M1) % P;
  else if (vx2 !== u) return null;
  if (x === 0n && sign === 1) return null;
  if (Number(x & 1n) !== sign) x = P - x;
  return { x, y };
}
function addPoints(a, b) {
  const t = D * a.x % P * b.x % P * a.y % P * b.y % P;
  return { x: modP((a.x * b.y + a.y * b.x) * inv(1n + t)), y: modP((a.y * b.y + a.x * b.x) * inv(modP(1n - t))) };
}

/** True when the raw 32-byte key is not a valid curve point or has order dividing 8. */
export function isWeakEd25519Key(raw) {
  const point = decodePoint(raw);
  if (!point) return true;
  let q = point;
  for (let i = 0; i < 3; i++) q = addPoints(q, q);
  return q.x === 0n && q.y === 1n;
}

/** Verifies a SEP-53 signature of `message` by `address`. Never throws. */
export function verifySep53Signature(address, message, signature) {
  try {
    const raw = decodeStellarPublicKey(address);
    const sig = decodeSignature(signature);
    if (!raw || !sig || isWeakEd25519Key(raw)) return false;
    const key = createPublicKey({ key: Buffer.concat([ED25519_SPKI_PREFIX, raw]), format: 'der', type: 'spki' });
    return cryptoVerify(null, sep53Digest(message), key, sig);
  } catch {
    return false;
  }
}
