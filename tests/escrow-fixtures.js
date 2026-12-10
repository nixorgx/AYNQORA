// Shared fixtures for the escrow tests (not a test file: the runner only picks *.test.js).
// IMPORTANT: Trustless Work responses below are FIXTURES written from the official v2 docs
// (https://docs.trustlesswork.com/trustless-work/v2-en/api-rest/, read 2026-12-10). They were NOT captured from
// the real API: no API key or network call was used. XDRs are synthetic envelopes with the real Stellar layout.
import { createHash, generateKeyPairSync, sign as cryptoSign } from 'node:crypto';
import { encodeStellarPublicKey } from '../api/_lib/wallet-ownership.js';
import { networkId } from '../api/_lib/stellar-xdr.js';

export const ISSUER = 'GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5';
export const MERCHANT_USER = '11111111-1111-4111-8111-111111111111';
export const PAYER_USER = '22222222-2222-4222-8222-222222222222';
export const OTHER_USER = '33333333-3333-4333-8333-333333333333';
export const ESCROW_ID = '44444444-4444-4444-8444-444444444444';
export const INTENT_ID = '55555555-5555-4555-8555-555555555555';
export const CONTRACT = 'C' + 'B'.repeat(55);
export const NOW = Date.parse('2026-12-10T12:00:00.000Z');

export function makeWallet() {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const raw = Buffer.from(publicKey.export({ format: 'jwk' }).x, 'base64url');
  return { raw, address: encodeStellarPublicKey(raw), privateKey };
}

export const merchant = makeWallet();
export const payer = makeWallet();
export const platform = makeWallet();
export const admin = makeWallet();
export const resolver = makeWallet();

export const ENV = Object.freeze({
  TRUSTLESS_WORK_API_KEY: 'testkeyid.testkeysecret-not-real',
  AYNQORA_ESCROW_PLATFORM_ADDRESS: platform.address,
  AYNQORA_ESCROW_ADMIN_ADDRESS: admin.address,
  AYNQORA_ESCROW_RESOLVER_ADDRESS: resolver.address,
  SUPABASE_URL: 'https://valid-project.supabase.co',
  SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_abcdefghijklmnopqrstuvwxyz',
  SUPABASE_SERVICE_ROLE_KEY: 'sb_secret_' + 'z'.repeat(30),
});

/** Synthetic unsigned v1 envelope: int32(2) | MuxedAccount ed25519(source) | filler | sigcount 0. */
export function unsignedXdr(source, filler = 'escrow-op') {
  const body = Buffer.concat([
    Buffer.from([0, 0, 0, 2]), Buffer.from([0, 0, 0, 0]), source.raw, Buffer.from(filler.padEnd(24, '.'), 'utf8'),
  ]);
  const hash = createHash('sha256').update(Buffer.concat([networkId(), body])).digest();
  return { xdr: Buffer.concat([body, Buffer.alloc(4)]).toString('base64'), hash: hash.toString('hex'), body, hashBytes: hash };
}

/** Signs the synthetic envelope with `wallet` (decorated signature: hint | len 64 | sig). */
export function signXdr(unsigned, wallet, { bodyOverride } = {}) {
  const body = bodyOverride || unsigned.body;
  const hash = createHash('sha256').update(Buffer.concat([networkId(), body])).digest();
  const signature = cryptoSign(null, hash, wallet.privateKey);
  const block = Buffer.concat([wallet.raw.subarray(28, 32), Buffer.from([0, 0, 0, 64]), signature]);
  return Buffer.concat([body, Buffer.from([0, 0, 0, 1]), block]).toString('base64');
}

export function escrowRow(overrides = {}) {
  return {
    id: ESCROW_ID, user_id: MERCHANT_USER, merchant_address: merchant.address, amount_text: '5.0000000',
    asset_code: 'USDC', asset_issuer: ISSUER, concept: 'Pedido 001', platform_fee_pct: 0, status: 'draft',
    network: 'testnet', payer_address: null, payer_user_id: null, contract_id: null,
    expires_at: new Date(NOW + 86400000).toISOString(), last_synced_at: null, ...overrides,
  };
}

export function fundedRow(overrides = {}) {
  return escrowRow({ status: 'funded', contract_id: CONTRACT, payer_address: payer.address, payer_user_id: PAYER_USER, ...overrides });
}

/** On-chain read fixture shaped like SingleReleaseV2EscrowResponse (docs: get-escrow). */
export function onchainEscrow(overrides = {}) {
  const base = {
    type: 'single-release-v2', contractId: CONTRACT, contractBaseId: 'base', engagementId: ESCROW_ID,
    title: 'AYNQORA: Pedido 001', description: 'AYNQORA Testnet escrow', amount: 5, balance: 0, platformFee: 0, receiverMemo: 0,
    trustline: { address: ISSUER, contractId: 'C' + 'D'.repeat(55), symbol: 'USDC' },
    roles: {
      approvers: [payer.address], serviceProviders: [merchant.address], platform: platform.address,
      releaseSigners: [payer.address], disputeResolvers: [resolver.address], receiver: merchant.address,
      admin: admin.address, observers: [],
    },
    milestones: [{ description: 'Entrega del pedido', status: 'pending', evidence: '', approvals: { target: 1, approvalCount: 0, approvedBy: [] } }],
    dispute: { isDisputed: false, reason: '', resolved: false },
    released: false,
  };
  return { ...base, ...overrides };
}

export const problem = (status, code, traceId = 'trace-123') => ({
  type: 'https://docs.trustlesswork.com/x', title: 'Problem', status, code, detail: 'secret upstream detail', traceId,
});

export function jsonResponse(status, data) {
  const text = JSON.stringify(data);
  return { ok: status >= 200 && status < 300, status, json: async () => JSON.parse(text), text: async () => text };
}
