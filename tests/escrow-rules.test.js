import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  escrowConfig, parseActionBody, authorizeAction, buildActionPayload, validateOnchainEscrow, deriveStatus,
  isTransitionAllowed, TRANSITIONS, STATUSES, decimalToStroops, numberToStroops, stroopsToDecimal, cleanFreeText,
  USDC_TESTNET_ISSUER, TW_DEFAULT_URL, rowRoles, hasRoleDrift,
} from '../api/_lib/escrow-rules.js';
import { verifySignedXdr, decodeBase64Strict } from '../api/_lib/stellar-xdr.js';
import { USDC_TESTNET_ISSUER as CLIENT_ISSUER } from '../src/utils.js';
import {
  ENV, ISSUER, MERCHANT_USER, PAYER_USER, OTHER_USER, CONTRACT, NOW, merchant, payer, platform, admin, resolver,
  escrowRow, fundedRow, onchainEscrow, unsignedXdr, signXdr, makeWallet, USDC_SAC,
} from './escrow-fixtures.js';

const config = escrowConfig(ENV);

test('server USDC issuer matches the browser constant', () => {
  assert.equal(USDC_TESTNET_ISSUER, CLIENT_ISSUER);
  assert.equal(config.issuer, ISSUER);
});

test('feature flag: no API key disables escrow; invalid config fails closed', () => {
  assert.deepEqual(escrowConfig({}), { enabled: false, reason: 'disabled' });
  assert.equal(config.enabled, true);
  assert.equal(config.baseUrl, TW_DEFAULT_URL);
  assert.equal(config.feePct, 0);
  assert.equal(escrowConfig({ ...ENV, TRUSTLESS_WORK_API_KEY: 'short' }).reason, 'invalid_api_key');
  assert.equal(escrowConfig({ ...ENV, TRUSTLESS_WORK_API_KEY: 'a'.repeat(20) + '\n' }).reason, 'invalid_api_key');
  for (const url of ['https://api.trustlesswork.com', 'https://dev.api.trustlesswork.com', 'http://beta.api.trustlesswork.com', 'https://evil.example']) {
    assert.equal(escrowConfig({ ...ENV, TRUSTLESS_WORK_API_URL: url }).reason, 'invalid_api_url', url);
  }
  assert.equal(escrowConfig({ ...ENV, TRUSTLESS_WORK_API_URL: TW_DEFAULT_URL + '/' }).enabled, true);
  assert.equal(escrowConfig({ ...ENV, AYNQORA_ESCROW_ADMIN_ADDRESS: '' }).reason, 'invalid_role_address');
  assert.equal(escrowConfig({ ...ENV, AYNQORA_ESCROW_ADMIN_ADDRESS: platform.address }).reason, 'overlapping_roles');
  assert.equal(escrowConfig({ ...ENV, AYNQORA_ESCROW_RESOLVER_ADDRESS: platform.address }).reason, 'overlapping_roles');
  assert.equal(escrowConfig({ ...ENV, USDC_ISSUER: 'nope' }).reason, 'invalid_usdc_issuer');
});

test('decimal helpers are exact', () => {
  assert.equal(decimalToStroops('5.0000000'), 50000000n);
  assert.equal(decimalToStroops('0.0000001'), 1n);
  assert.equal(decimalToStroops('1.00000001'), null);
  assert.equal(decimalToStroops('-1'), null);
  assert.equal(decimalToStroops('1e3'), null);
  assert.equal(numberToStroops(5), 50000000n);
  assert.equal(numberToStroops(0.1), 1000000n);
  assert.equal(numberToStroops(1.23456789), null);
  assert.equal(numberToStroops(-1), null);
  assert.equal(numberToStroops(NaN), null);
  assert.equal(numberToStroops('2.5'), 25000000n);
  assert.equal(stroopsToDecimal(50000000n), '5');
  assert.equal(stroopsToDecimal(12345678n), '1.2345678');
});

test('action body: strict validation, reason required for dispute, unsafe text rejected', () => {
  const ok = parseActionBody({ escrowId: ESCROW(), action: 'fund', signer: payer.address });
  assert.equal(ok.ok, true);
  assert.equal(parseActionBody({ escrowId: 'x', action: 'fund', signer: payer.address }).ok, false);
  assert.equal(parseActionBody({ escrowId: ESCROW(), action: 'resolve', signer: payer.address }).ok, false);
  assert.equal(parseActionBody({ escrowId: ESCROW(), action: 'update', signer: payer.address }).ok, false);
  assert.equal(parseActionBody({ escrowId: ESCROW(), action: 'fund', signer: 'G' + 'A'.repeat(55) }).ok, false);
  assert.equal(parseActionBody({ escrowId: ESCROW(), action: 'dispute', signer: payer.address }).ok, false);
  assert.equal(parseActionBody({ escrowId: ESCROW(), action: 'dispute', signer: payer.address, reason: 'x'.repeat(501) }).ok, false);
  assert.equal(parseActionBody({ escrowId: ESCROW(), action: 'dispute', signer: payer.address, reason: 'a‮b' }).ok, false);
  assert.equal(parseActionBody({ escrowId: ESCROW(), action: 'dispute', signer: payer.address, reason: ' No llegó ' }).value.reason, 'No llegó');
  assert.equal(parseActionBody({ escrowId: ESCROW(), action: 'deliver', signer: merchant.address, evidence: 'guia\u0000' }).ok, false);
  assert.equal(parseActionBody({ escrowId: ESCROW(), action: 'deliver', signer: merchant.address }).ok, true);
  assert.equal(cleanFreeText('<b>x</b>'), '<b>x</b>', 'HTML is escaped at render time, not here');
});
function ESCROW() { return escrowRow().id; }

const authorize = (action, userId, signer, row, extra = {}) =>
  authorizeAction({ action, userId, signer, row, config, now: NOW, merchantVerified: true, ...extra });

test('authorization: deploy by a payer only, never by the merchant or AYNQORA wallets', () => {
  assert.equal(authorize('deploy', PAYER_USER, payer.address, escrowRow()).ok, true);
  assert.equal(authorize('deploy', MERCHANT_USER, payer.address, escrowRow()).reason, 'merchant_cannot_pay');
  for (const signer of [merchant.address, platform.address, admin.address, resolver.address]) {
    assert.equal(authorize('deploy', PAYER_USER, signer, escrowRow()).reason, 'signer_not_allowed');
  }
  assert.equal(authorize('deploy', PAYER_USER, payer.address, escrowRow({ expires_at: new Date(NOW - 1).toISOString() })).reason, 'expired');
  assert.equal(authorize('deploy', PAYER_USER, payer.address, fundedRow()).reason, 'invalid_state');
  assert.equal(authorize('deploy', PAYER_USER, payer.address, escrowRow(), { merchantVerified: false }).reason, 'merchant_unverified');
});

test('authorization: only the bound payer funds and releases, only the merchant delivers', () => {
  const awaiting = fundedRow({ status: 'awaiting_funding' });
  assert.equal(authorize('fund', PAYER_USER, payer.address, awaiting).ok, true);
  assert.equal(authorize('fund', OTHER_USER, payer.address, awaiting).reason, 'not_payer');
  assert.equal(authorize('fund', PAYER_USER, makeWallet().address, awaiting).reason, 'not_payer');
  assert.equal(authorize('fund', MERCHANT_USER, merchant.address, awaiting).reason, 'not_payer');
  assert.equal(authorize('fund', PAYER_USER, payer.address, fundedRow()).reason, 'invalid_state');

  assert.equal(authorize('approve_release', PAYER_USER, payer.address, fundedRow()).ok, true);
  assert.equal(authorize('approve_release', PAYER_USER, payer.address, fundedRow({ status: 'delivered' })).ok, true);
  assert.equal(authorize('approve_release', MERCHANT_USER, merchant.address, fundedRow()).reason, 'not_payer');
  assert.equal(authorize('approve_release', PAYER_USER, payer.address, fundedRow({ status: 'disputed' })).reason, 'invalid_state');

  assert.equal(authorize('deliver', MERCHANT_USER, merchant.address, fundedRow()).ok, true);
  assert.equal(authorize('deliver', PAYER_USER, payer.address, fundedRow()).reason, 'not_merchant');
  assert.equal(authorize('deliver', MERCHANT_USER, makeWallet().address, fundedRow()).reason, 'not_merchant');
  assert.equal(authorize('deliver', MERCHANT_USER, merchant.address, fundedRow({ status: 'delivered' })).reason, 'invalid_state');

  assert.equal(authorize('dispute', PAYER_USER, payer.address, fundedRow()).ok, true);
  assert.equal(authorize('dispute', MERCHANT_USER, merchant.address, fundedRow({ status: 'delivered' })).ok, true);
  assert.equal(authorize('dispute', OTHER_USER, payer.address, fundedRow()).reason, 'not_party');
  assert.equal(authorize('dispute', PAYER_USER, payer.address, fundedRow({ status: 'awaiting_funding' })).reason, 'invalid_state');
});

test('authorization rejects rows with foreign asset, issuer or bad amount', () => {
  assert.equal(authorize('deploy', PAYER_USER, payer.address, escrowRow({ asset_issuer: merchant.address })).reason, 'asset_mismatch');
  assert.equal(authorize('deploy', PAYER_USER, payer.address, escrowRow({ asset_code: 'XLM' })).reason, 'asset_mismatch');
  assert.equal(authorize('deploy', PAYER_USER, payer.address, escrowRow({ amount_text: '0' })).reason, 'bad_amount');
  assert.equal(authorize('deploy', PAYER_USER, payer.address, null).reason, 'not_found');
});

test('payloads come from the row and config only', () => {
  const deploy = buildActionPayload('deploy', { row: escrowRow(), config, signer: payer.address });
  assert.deepEqual(deploy.roles, {
    approvers: [payer.address], serviceProviders: [merchant.address], platform: platform.address,
    releaseSigners: [payer.address], disputeResolvers: [resolver.address], receiver: merchant.address,
    admin: admin.address, observers: [],
  });
  assert.equal(deploy.engagementId, escrowRow().id);
  assert.equal(deploy.amount, 5);
  assert.equal(deploy.platformFee, 0);
  assert.deepEqual(deploy.trustline, { symbol: 'USDC', address: ISSUER });
  assert.deepEqual(deploy.milestones, [{ description: 'Entrega del pedido', approvalsTarget: 1 }]);
  assert.deepEqual(buildActionPayload('fund', { row: fundedRow({ amount_text: '1.2500000' }), config, signer: payer.address }),
    { contractId: CONTRACT, signer: payer.address, amount: 1.25 });
  assert.deepEqual(buildActionPayload('deliver', { row: fundedRow(), config, signer: merchant.address, extra: { evidence: 'guia 123' } }),
    { contractId: CONTRACT, serviceProvider: merchant.address, updates: [{ index: 0, newStatus: 'completed', newEvidence: 'guia 123' }] });
  assert.deepEqual(buildActionPayload('approve_release', { row: fundedRow(), config, signer: payer.address }),
    { contractId: CONTRACT, signer: payer.address, milestoneIndexes: [0] });
  assert.deepEqual(buildActionPayload('dispute', { row: fundedRow(), config, signer: payer.address, extra: { reason: 'no llego' } }),
    { contractId: CONTRACT, signer: payer.address, reason: 'no llego' });
});

test('on-chain validation accepts the expected escrow and rejects every tampered field', () => {
  const ctx = { row: fundedRow(), config, contractId: CONTRACT, payer: payer.address };
  assert.deepEqual(validateOnchainEscrow(onchainEscrow(), ctx), { ok: true });
  const roles = onchainEscrow().roles;
  const cases = {
    contract_mismatch: { contractId: 'C' + 'E'.repeat(55) },
    engagement_mismatch: { engagementId: 'other' },
    asset_mismatch: { trustline: { symbol: 'USDC', address: merchant.address, contractId: 'C' } },
    amount_mismatch: { amount: 4.9999999 },
    fee_mismatch: { platformFee: 1 },
    merchant_roles_mismatch: { roles: { ...roles, receiver: payer.address } },
    payer_roles_mismatch: { roles: { ...roles, releaseSigners: [payer.address, merchant.address] } },
    platform_roles_mismatch: { roles: { ...roles, admin: payer.address } },
    observers_present: { roles: { ...roles, observers: [merchant.address] } },
    milestones_mismatch: { milestones: [] },
  };
  for (const [reason, override] of Object.entries(cases)) {
    assert.equal(validateOnchainEscrow(onchainEscrow(override), ctx).reason, reason, reason);
  }
  assert.equal(validateOnchainEscrow(null, ctx).reason, 'malformed');
  assert.equal(validateOnchainEscrow(onchainEscrow(), { ...ctx, payer: makeWallet().address }).reason, 'payer_roles_mismatch');
});

test('status derivation truth table', () => {
  const amount = 50000000n;
  const derive = (over, balance, fundConfirmed = true) => deriveStatus({ onchain: onchainEscrow(over), balance, amount, fundConfirmed });
  assert.equal(derive({}, 0n), 'awaiting_funding');
  assert.equal(derive({}, amount - 1n), 'awaiting_funding');
  assert.equal(derive({}, amount, false), 'awaiting_funding', 'balance without Horizon-confirmed funding is not enough');
  assert.equal(derive({}, amount), 'funded');
  assert.equal(derive({}, amount + 1n), 'funded');
  const done = { milestones: [{ ...onchainEscrow().milestones[0], status: 'completed' }] };
  assert.equal(derive(done, amount), 'delivered');
  assert.equal(derive(done, 0n), 'awaiting_funding');
  assert.equal(derive({ dispute: { isDisputed: true, resolved: false } }, amount), 'disputed');
  assert.equal(derive({ dispute: { isDisputed: true, resolved: true } }, 0n), 'resolved');
  assert.equal(derive({ released: true }, 0n), 'released');
});

test('state machine: valid transitions only, terminal states closed, and SQL mirrors JS', () => {
  assert.equal(isTransitionAllowed('draft', 'awaiting_funding'), true);
  assert.equal(isTransitionAllowed('draft', 'funded'), false);
  assert.equal(isTransitionAllowed('funded', 'awaiting_funding'), false);
  assert.equal(isTransitionAllowed('disputed', 'released'), false);
  assert.equal(isTransitionAllowed('released', 'disputed'), false);
  assert.equal(isTransitionAllowed('funded', 'funded'), true);
  assert.equal(isTransitionAllowed('bogus', 'bogus'), false);
  const sql = readFileSync(new URL('../supabase/migrations/20261211030000_escrow.sql', import.meta.url), 'utf8');
  for (const from of STATUSES) {
    const line = sql.match(new RegExp(`when p_from = '${from}' then p_to in \\(([^)]*)\\)`));
    const sqlTargets = line ? line[1].replace(/'/g, '').split(',').map(s => s.trim()).sort() : [];
    assert.deepEqual(sqlTargets, [...TRANSITIONS[from]].sort(), from);
  }
});

test('migration keeps escrow writes server-side', () => {
  const sql = readFileSync(new URL('../supabase/migrations/20261211030000_escrow.sql', import.meta.url), 'utf8');
  assert.match(sql, /enable row level security/);
  assert.doesNotMatch(sql, /grant (update|delete)[^;]*to authenticated/i);
  assert.match(sql, /grant execute on function public\.ayn_escrow_apply_sync\([^)]*\) to service_role;/);
  assert.match(sql, /revoke all on function public\.ayn_escrow_apply_sync\([^)]*\) from public, anon, authenticated;/);
  assert.match(sql, /ayn_public_escrow[\s\S]*security definer set search_path = ''/);
  assert.doesNotMatch(sql.split('function public.ayn_public_escrow')[1].split('$$;')[0], /user_id,|payer_user_id|onchain_snapshot|dispute_reason/);
});

test('config: factory allowlist is mandatory (fail closed), wasm allowlist optional, USDC SAC derived', () => {
  assert.equal(escrowConfig({ ...ENV, AYNQORA_ESCROW_FACTORY_CONTRACTS: '' }).reason, 'invalid_factory_allowlist');
  assert.equal(escrowConfig({ ...ENV, AYNQORA_ESCROW_FACTORY_CONTRACTS: 'GABC' }).reason, 'invalid_factory_allowlist');
  assert.equal(escrowConfig({ ...ENV, AYNQORA_ESCROW_WASM_HASHES: 'xyz' }).reason, 'invalid_wasm_allowlist');
  assert.equal(config.usdcContract, USDC_SAC);
  assert.equal(USDC_SAC, 'CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA', 'Circle Testnet USDC SAC');
  assert.deepEqual(config.factories, [ENV.AYNQORA_ESCROW_FACTORY_CONTRACTS]);
});

test('merchant verification is required for deploy and deliver only; roles drift blocks without tampering', () => {
  assert.equal(authorize('approve_release', PAYER_USER, payer.address, fundedRow(), { merchantVerified: false }).ok, true);
  assert.equal(authorize('dispute', PAYER_USER, payer.address, fundedRow(), { merchantVerified: false }).ok, true);
  assert.equal(authorize('deliver', MERCHANT_USER, merchant.address, fundedRow(), { merchantVerified: false }).reason, 'merchant_unverified');
  assert.equal(authorize('approve_release', PAYER_USER, payer.address, fundedRow({ admin_address: makeWallet().address })).reason, 'config_drift');
  assert.equal(hasRoleDrift(fundedRow(), config), false);
  assert.deepEqual(rowRoles(escrowRow(), config), { platform: config.platform, admin: config.admin, resolver: config.resolver });
});

test('expected payer: only that address may deploy and only it validates on-chain', () => {
  const row = escrowRow({ expected_payer_address: payer.address });
  assert.equal(authorize('deploy', PAYER_USER, payer.address, row).ok, true);
  assert.equal(authorize('deploy', OTHER_USER, makeWallet().address, row).reason, 'not_expected_payer');
  const linked = fundedRow({ expected_payer_address: makeWallet().address });
  assert.equal(validateOnchainEscrow(onchainEscrow(), { row: linked, config, contractId: CONTRACT, payer: payer.address }).reason, 'payer_roles_mismatch');
});

test('on-chain roles are compared with the roles stored in the row', () => {
  const ctx = { row: fundedRow({ resolver_address: makeWallet().address }), config, contractId: CONTRACT, payer: payer.address };
  assert.equal(validateOnchainEscrow(onchainEscrow(), ctx).reason, 'platform_roles_mismatch');
});

test('trustline: issuer or SAC address accepted, a foreign token contract is not', () => {
  const ctx = { row: fundedRow(), config, contractId: CONTRACT, payer: payer.address };
  assert.equal(validateOnchainEscrow(onchainEscrow({ trustline: { symbol: 'USDC', address: USDC_SAC, contractId: USDC_SAC } }), ctx).ok, true);
  assert.equal(validateOnchainEscrow(onchainEscrow({ trustline: { symbol: 'USDC', address: ISSUER, contractId: CONTRACT } }), ctx).reason, 'asset_mismatch');
});

test('free text rejects zero-width, bidi, line separators and BOM', () => {
  for (const code of [0x200b, 0x200f, 0x2028, 0x2029, 0x202e, 0x2066, 0xfeff, 0x0000, 0x0085]) {
    assert.equal(cleanFreeText('a' + String.fromCharCode(code) + 'b'), null, code.toString(16));
  }
  assert.equal(cleanFreeText('Envío nº 5 — ok'), 'Envío nº 5 — ok');
});

test('XDR: signed verification against an intent', () => {
  const unsigned = unsignedXdr(payer);
  const intent = { tx_hash: unsigned.hash, tx_body_len: unsigned.body.length, signer: payer.address };
  assert.deepEqual(verifySignedXdr(signXdr(unsigned, payer), intent), { ok: true });
  assert.equal(verifySignedXdr(signXdr(unsigned, merchant), intent).reason, 'missing_signer_signature');
  const tamperedBody = Buffer.from(unsigned.body); tamperedBody[tamperedBody.length - 1] ^= 1;
  assert.equal(verifySignedXdr(signXdr(unsigned, payer, { bodyOverride: tamperedBody }), intent).reason, 'hash_mismatch');
  assert.equal(verifySignedXdr(unsigned.xdr, intent).reason, 'bad_signature_block', 'unsigned envelope rejected');
  const trailing = Buffer.concat([Buffer.from(signXdr(unsigned, payer), 'base64'), Buffer.alloc(4)]).toString('base64');
  assert.equal(verifySignedXdr(trailing, intent).reason, 'bad_signature_block');
  assert.equal(verifySignedXdr('not base64!', intent).reason, 'malformed_xdr');
  assert.equal(decodeBase64Strict('QQ'), null);
  assert.equal(decodeBase64Strict('QR=='), null, 'non-canonical padding bits');
});
