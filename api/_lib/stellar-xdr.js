// Byte-level check of a SIGNED envelope sent by the browser (server side): it must carry byte-for-byte the
// transaction body of an intent (so the same hash) plus only a well-formed signature block with at least one
// valid ed25519 signature from the signer. The UNSIGNED transaction itself is parsed and inspected with
// @stellar/stellar-sdk in api/_lib/escrow-tx.js before the intent is stored.
//
// XDR layout (Stellar protocol, stellar-xdr Stellar-transaction.x):
//   TransactionEnvelope = union { ENVELOPE_TYPE_TX (2): TransactionV1Envelope { Transaction tx; DecoratedSignature signatures<20>; } }
//   Transaction starts with MuxedAccount sourceAccount = union { KEY_TYPE_ED25519 (0): uint256 | KEY_TYPE_MUXED_ED25519 (0x100): { uint64 id; uint256 ed25519 } }
//   DecoratedSignature = { opaque hint[4]; opaque signature<64>; }  -> 4 + 4 (length) + 64 = 72 bytes for ed25519
//   tx hash = sha256( sha256(networkPassphrase) || int32(ENVELOPE_TYPE_TX) || Transaction )
// Because an envelope is "int32(2) || Transaction || signatures", the hash is sha256(networkId || envelope_without_signatures).
import { createHash, createPublicKey, verify as cryptoVerify } from 'node:crypto';
import { decodeStellarPublicKey } from './wallet-ownership.js';

export const TESTNET_PASSPHRASE = 'Test SDF Network ; September 2015';
export const MAX_XDR_BASE64_LENGTH = 60000;
const SIGNATURE_BLOCK_BYTES = 72;
const MAX_SIGNATURES = 20;
const BASE64_PATTERN = /^[A-Za-z0-9+/]+={0,2}$/;
const HASH_PATTERN = /^[a-f0-9]{64}$/;
const ED25519_SPKI_PREFIX = Buffer.from('302a300506032b6570032100', 'hex');

export function networkId(passphrase = TESTNET_PASSPHRASE) {
  return createHash('sha256').update(passphrase, 'utf8').digest();
}

/** Strict base64 decoding: canonical padding, length multiple of 4, round-trips exactly. */
export function decodeBase64Strict(text) {
  if (typeof text !== 'string' || !text || text.length > MAX_XDR_BASE64_LENGTH) return null;
  if (text.length % 4 !== 0 || !BASE64_PATTERN.test(text)) return null;
  const bytes = Buffer.from(text, 'base64');
  return bytes.toString('base64') === text ? bytes : null;
}

export function txHashOfBody(body, passphrase = TESTNET_PASSPHRASE) {
  return createHash('sha256').update(Buffer.concat([networkId(passphrase), body])).digest('hex');
}

/**
 * Checks a signed envelope against an intent { tx_hash, tx_body_len, signer }.
 * Returns { ok: true } or { ok: false, reason } with reason in:
 * malformed_xdr | hash_mismatch | bad_signature_block | missing_signer_signature
 */
export function verifySignedXdr(base64, intent, passphrase = TESTNET_PASSPHRASE) {
  const bytes = decodeBase64Strict(base64);
  const bodyLength = Number(intent?.tx_body_len);
  if (!bytes || !Number.isInteger(bodyLength) || bodyLength < 44 || bytes.length < bodyLength + 4) {
    return { ok: false, reason: 'malformed_xdr' };
  }
  if (!HASH_PATTERN.test(String(intent?.tx_hash || ''))) return { ok: false, reason: 'malformed_xdr' };
  const body = bytes.subarray(0, bodyLength);
  const hashBytes = createHash('sha256').update(Buffer.concat([networkId(passphrase), body])).digest();
  if (hashBytes.toString('hex') !== intent.tx_hash) return { ok: false, reason: 'hash_mismatch' };
  const count = bytes.readUInt32BE(bodyLength);
  if (count < 1 || count > MAX_SIGNATURES || bytes.length !== bodyLength + 4 + count * SIGNATURE_BLOCK_BYTES) {
    return { ok: false, reason: 'bad_signature_block' };
  }
  const raw = decodeStellarPublicKey(intent.signer);
  if (!raw) return { ok: false, reason: 'missing_signer_signature' };
  const hint = raw.subarray(28, 32);
  const key = createPublicKey({ key: Buffer.concat([ED25519_SPKI_PREFIX, raw]), format: 'der', type: 'spki' });
  for (let i = 0; i < count; i++) {
    const offset = bodyLength + 4 + i * SIGNATURE_BLOCK_BYTES;
    if (bytes.readUInt32BE(offset + 4) !== 64) return { ok: false, reason: 'bad_signature_block' };
    if (!bytes.subarray(offset, offset + 4).equals(hint)) continue;
    try {
      if (cryptoVerify(null, hashBytes, key, bytes.subarray(offset + 8, offset + 72))) return { ok: true };
    } catch { /* invalid signature bytes: keep looking */ }
  }
  return { ok: false, reason: 'missing_signer_signature' };
}
