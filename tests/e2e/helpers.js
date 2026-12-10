import { createPrivateKey, createPublicKey } from 'node:crypto';

const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const PUBLIC_KEY_VERSION = 6 << 3; // prefijo "G" de StrKey

function crc16Xmodem(bytes) {
  let crc = 0;
  for (const byte of bytes) {
    crc ^= byte << 8;
    for (let i = 0; i < 8; i += 1) {
      crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
    }
  }
  return crc;
}

function base32(bytes) {
  let bits = 0;
  let value = 0;
  let out = '';
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += BASE32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += BASE32[(value << (5 - bits)) & 31];
  return out;
}

/**
 * Dirección pública Stellar (G...) con checksum válido, sin red ni SDK.
 * Se deriva de una semilla ed25519 fija, por lo que es determinista.
 */
export function makeTestPublicKey(seedByte = 7) {
  const seed = Buffer.alloc(32, seedByte);
  const pkcs8Prefix = Buffer.from('302e020100300506032b657004220420', 'hex');
  const privateKey = createPrivateKey({
    key: Buffer.concat([pkcs8Prefix, seed]),
    format: 'der',
    type: 'pkcs8',
  });
  const raw = createPublicKey(privateKey).export({ format: 'jwk' }).x;
  const publicBytes = Buffer.from(raw, 'base64url');
  const payload = Buffer.concat([Buffer.from([PUBLIC_KEY_VERSION]), publicBytes]);
  const checksum = Buffer.alloc(2);
  checksum.writeUInt16LE(crc16Xmodem(payload));
  return base32(Buffer.concat([payload, checksum]));
}

/** Evita depender de Horizon: toda consulta de cuenta responde 404 (cuenta inexistente). */
export async function stubHorizon(page) {
  await page.route('https://horizon-testnet.stellar.org/**', (route) =>
    route.fulfill({ status: 404, contentType: 'application/json', body: '{"status":404}' }),
  );
}
