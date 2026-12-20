// H1: real inspection of the unsigned transactions Trustless Work returns. Hostile XDRs must never reach a wallet.
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { Address, xdr, nativeToScVal } from '@stellar/stellar-sdk';
import { escrowConfig } from '../api/_lib/escrow-rules.js';
import { inspectEscrowTransaction, predictContractId, MAX_VALIDITY_SECONDS, TW_TESTNET_LEGACY_FEE_ADDRESS } from '../api/_lib/escrow-tx.js';
import { verifySignedXdr } from '../api/_lib/stellar-xdr.js';
import { encodeStellarPublicKey } from '../api/_lib/wallet-ownership.js';
import {
  ENV, NOW, AMOUNT, CONTRACT, FACTORY, SALT, USDC_SAC, merchant, payer, stranger, platform,
  escrowRow, fundedRow, buildTwTx, feeBumped, ops, honestCall, escrowScVal, signXdr,
} from './escrow-fixtures.js';

const config = escrowConfig(ENV);
const roles = { platform: config.platform, admin: config.admin, resolver: config.resolver };
const rowFor = action => (action === 'deploy' ? escrowRow() : action === 'fund' ? fundedRow({ status: 'awaiting_funding' }) : fundedRow());
const signerFor = action => (action === 'deliver' ? merchant.address : payer.address);

function inspect(action, tx, extra = {}) {
  return inspectEscrowTransaction(tx.xdr, {
    action, signer: signerFor(action), row: rowFor(action), config, roles, now: NOW,
    expected: { txHash: tx.hash, contractId: action === 'deploy' ? CONTRACT : null, reason: 'No llego', evidence: null, ...extra },
  });
}
const reasonOf = (action, opts, extra) => inspect(action, buildTwTx(action, signerFor(action), opts), extra).reason;

test('honest transactions for every action pass, with the hash and body length used later at submit', () => {
  for (const action of ['deploy', 'fund', 'approve_release', 'deliver', 'dispute']) {
    const tx = buildTwTx(action, signerFor(action));
    const result = inspect(action, tx);
    assert.equal(result.ok, true, action + ': ' + result.reason);
    assert.equal(result.hash, tx.hash);
    assert.equal(result.bodyLength, tx.body.length);
  }
  assert.equal(predictContractId(FACTORY, SALT), CONTRACT);
});

test('the reviewer PoC (valid header + random bytes) is rejected', () => {
  const u32 = n => { const b = Buffer.alloc(4); b.writeUInt32BE(n); return b; };
  const raw = randomBytes(32);
  const env = Buffer.concat([u32(2), u32(0), raw, randomBytes(200), u32(0)]).toString('base64');
  const result = inspectEscrowTransaction(env, {
    action: 'fund', signer: encodeStellarPublicKey(raw), row: rowFor('fund'), config, roles, now: NOW, expected: { txHash: 'a'.repeat(64) },
  });
  assert.equal(result.ok, false);
});

test('extra or replaced operations are rejected (SetOptions, AccountMerge, Payment, several ops)', () => {
  assert.equal(reasonOf('fund', { extraOps: [ops.setOptions(payer.address)] }), 'operation_count');
  assert.equal(reasonOf('fund', { preOps: [ops.accountMerge(payer.address)] }), 'operation_count');
  assert.equal(reasonOf('approve_release', { extraOps: [ops.payment(payer.address)] }), 'operation_count');
  assert.equal(reasonOf('dispute', { extraOps: [ops.payment(payer.address), ops.setOptions(payer.address)] }), 'operation_count');
});

test('envelope-level attacks: fee bump, source, op source, fee, timebounds, already signed', () => {
  const honest = buildTwTx('fund', payer.address);
  const bumped = feeBumped(honest);
  assert.equal(inspect('fund', bumped).reason, 'unsupported_envelope');
  assert.equal(inspect('fund', buildTwTx('fund', stranger.address)).reason, 'source_mismatch');
  assert.equal(reasonOf('fund', { opSource: stranger.address }), 'operation_source');
  assert.equal(reasonOf('fund', { fee: 200_000_000 }), 'fee_too_high');
  assert.equal(reasonOf('fund', { noTimebounds: true }), 'missing_timebounds');
  assert.equal(reasonOf('fund', { maxTime: 0 }), 'bad_timebounds');
  assert.equal(reasonOf('fund', { maxTime: Math.floor(NOW / 1000) + MAX_VALIDITY_SECONDS + 3600 }), 'bad_timebounds');
  assert.equal(reasonOf('fund', { maxTime: Math.floor(NOW / 1000) - 10 }), 'bad_timebounds');
  assert.equal(inspect('fund', honest, { txHash: 'f'.repeat(64) }).reason, 'hash_mismatch');
  assert.equal(inspect('fund', { xdr: signXdr(honest, payer), hash: honest.hash }).reason, 'already_signed');
  assert.equal(inspect('fund', { xdr: 'AAAA', hash: honest.hash }).reason, 'malformed_xdr');
});

test('fund: amount, contract, function and escrow struct must match the database', () => {
  assert.equal(reasonOf('fund', { callArgs: { amount: AMOUNT + 1n } }), 'bad_args');
  const other = buildTwTx('fund', payer.address, { call: { contract: FACTORY } });
  assert.equal(inspect('fund', other).reason, 'bad_args');
  assert.equal(reasonOf('fund', { call: { fn: 'release_funds' } }), 'function_mismatch');
  const call = honestCall('fund', { signer: payer.address });
  const badEscrow = [call.args[0], escrowScVal({ receiver: stranger.address }), call.args[2]];
  assert.equal(reasonOf('fund', { call: { args: badEscrow } }), 'escrow_mismatch');
});

test('fund: the authorization tree may only contain the exact USDC transfer to the escrow', () => {
  const call = honestCall('fund', { signer: payer.address });
  const toThirdParty = new xdr.SorobanAuthorizedInvocation({
    function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(new xdr.InvokeContractArgs({
      contractAddress: Address.fromString(USDC_SAC).toScAddress(), functionName: 'transfer',
      args: [Address.fromString(payer.address).toScVal(), Address.fromString(stranger.address).toScVal(), nativeToScVal(AMOUNT, { type: 'i128' })],
    })),
    subInvocations: [],
  });
  assert.equal(reasonOf('fund', { call: { subs: [toThirdParty] } }), 'auth_tree_mismatch');
  assert.equal(reasonOf('fund', { call: { subs: [call.subs[0], toThirdParty] } }), 'auth_tree_mismatch');
  assert.equal(reasonOf('fund', { call: { subs: [] } }), 'auth_tree_mismatch');
  assert.equal(reasonOf('fund', { addressCredentials: true }), 'auth_credentials');
  assert.equal(reasonOf('fund', { authEntries: [] }), 'auth_count');
  // auth root differing from the operation (e.g. authorizes a bigger amount than the call shows)
  const bigger = honestCall('fund', { signer: payer.address, amount: AMOUNT * 100n });
  const root = new xdr.SorobanAuthorizedInvocation({
    function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(new xdr.InvokeContractArgs({
      contractAddress: Address.fromString(CONTRACT).toScAddress(), functionName: 'fund_escrow', args: bigger.args,
    })),
    subInvocations: bigger.subs,
  });
  assert.equal(reasonOf('fund', { authRoot: root }), 'auth_root_mismatch');
});

test('release, deliver and dispute: no sub-invocations, exact arguments', () => {
  const nested = honestCall('fund', { signer: payer.address }).subs;
  assert.equal(reasonOf('approve_release', { call: { subs: nested } }), 'auth_tree_mismatch');
  assert.equal(reasonOf('dispute', { callArgs: { reason: 'otra cosa' } }), 'bad_args');
  assert.equal(reasonOf('deliver', { callArgs: { evidence: 'guia 999' } }), 'bad_args');
  const withEvidence = buildTwTx('deliver', merchant.address, { callArgs: { evidence: 'guia 123' } });
  assert.equal(inspect('deliver', withEvidence, { evidence: 'guia 123' }).ok, true);
});

test('deploy: factory allowlist, predicted contract id, wasm allowlist and the initial escrow are enforced', () => {
  assert.equal(reasonOf('deploy', { call: { contract: CONTRACT } }), 'factory_not_allowed');
  assert.equal(inspect('deploy', buildTwTx('deploy', payer.address), { contractId: predictContractId(FACTORY, Buffer.alloc(32, 4)) }).reason, 'contract_id_mismatch');
  const strict = escrowConfig({ ...ENV, AYNQORA_ESCROW_WASM_HASHES: 'ab'.repeat(32) });
  const tx = buildTwTx('deploy', payer.address);
  const result = inspectEscrowTransaction(tx.xdr, {
    action: 'deploy', signer: payer.address, row: escrowRow(), config: strict, roles, now: NOW,
    expected: { txHash: tx.hash, contractId: CONTRACT },
  });
  assert.equal(result.reason, 'wasm_not_allowed');
  const call = honestCall('deploy', { signer: payer.address });
  const args = [...call.args];
  args[4] = xdr.ScVal.scvVec([escrowScVal({ payerAddress: payer.address, receiver: platform.address })]);
  assert.equal(reasonOf('deploy', { call: { args } }), 'escrow_mismatch');
  const wrongPayer = [...call.args];
  wrongPayer[4] = xdr.ScVal.scvVec([escrowScVal({ payerAddress: stranger.address })]);
  assert.equal(reasonOf('deploy', { call: { args: wrongPayer } }), 'escrow_mismatch');
});

test('a signed copy of an inspected transaction verifies; any other body does not', () => {
  const tx = buildTwTx('fund', payer.address);
  const result = inspect('fund', tx);
  const intent = { tx_hash: result.hash, tx_body_len: result.bodyLength, signer: payer.address };
  assert.deepEqual(verifySignedXdr(signXdr(tx, payer), intent), { ok: true });
  const other = buildTwTx('fund', payer.address, { fee: 600000 });
  assert.equal(verifySignedXdr(signXdr(other, payer), intent).reason, 'hash_mismatch');
  assert.equal(verifySignedXdr(signXdr(tx, merchant), intent).reason, 'missing_signer_signature');
});

test('legacy Testnet release uses only the verified protocol fee recipient and milestone zero', () => {
  const addr = a => Address.fromString(a).toScVal();
  const vec = (...indices) => xdr.ScVal.scvVec(indices.map(i => xdr.ScVal.scvU32(i)));
  const honest = [addr(payer.address), addr(TW_TESTNET_LEGACY_FEE_ADDRESS), vec(0)];
  assert.equal(inspect('approve_release', buildTwTx('approve_release', payer.address, { call: { args: honest } })).ok, true);
  assert.equal(reasonOf('approve_release', { call: { args: [addr(payer.address), addr(stranger.address), vec(0)] } }), 'fee_recipient_mismatch');
  assert.equal(reasonOf('approve_release', { call: { args: [addr(payer.address), addr(TW_TESTNET_LEGACY_FEE_ADDRESS), vec(1)] } }), 'bad_args');
  assert.equal(reasonOf('approve_release', { call: { args: [addr(payer.address), addr(TW_TESTNET_LEGACY_FEE_ADDRESS), vec(0, 1)] } }), 'bad_args');
  assert.equal(reasonOf('approve_release', { call: { args: [addr(payer.address), addr(TW_TESTNET_LEGACY_FEE_ADDRESS), xdr.ScVal.scvVec([xdr.ScVal.scvI32(0)])] } }), 'bad_args');
  assert.equal(reasonOf('approve_release', { call: { args: [addr(stranger.address), addr(TW_TESTNET_LEGACY_FEE_ADDRESS), vec(0)] } }), 'bad_args');
  assert.equal(reasonOf('approve_release', { call: { contract: FACTORY, args: honest } }), 'bad_args');
  assert.equal(reasonOf('approve_release', { call: { args: honest, subs: honestCall('fund', { signer: payer.address }).subs } }), 'auth_tree_mismatch');
});
