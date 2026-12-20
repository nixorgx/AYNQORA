// Real inspection of the UNSIGNED Soroban transactions returned by Trustless Work, before any wallet sees them.
// Uses @stellar/stellar-sdk 16.4.1 (pinned, same version as the frontend) to parse the XDR instead of a hand-written
// parser. A malicious or compromised TW must not be able to make a user sign anything other than the exact
// escrow call AYNQORA expects, with the amounts and addresses stored in the database.
//
// Function names and argument order come from the public contract source, Trustless-Work/
// trustlesswork-smart-contract-stellar, branch single-release-main-v2-cctp, contracts/escrow/src/contract.rs
// (read 2026-12-11). Whether beta.api runs exactly that build is [a confirmar]: if TW changes the ABI, this check
// fails CLOSED (the action answers 502 and nothing is signed).
import { Address, Asset, FeeBumpTransaction, Networks, StrKey, TransactionBuilder, hash, scValToNative, xdr } from '@stellar/stellar-sdk';
import { MILESTONE_DONE, decimalToStroops } from './escrow-rules.js';

export const MAX_FEE_STROOPS = 100_000_000n; // 10 XLM: generous upper bound for a Soroban deploy on Testnet
export const MAX_VALIDITY_SECONDS = 15 * 60;
const CLOCK_SKEW_SECONDS = 60;
const INIT_FN = 'initialize_escrow';
const DEPLOY_FN = 'tw_new_single_release_escrow';
// Testnet legacy v2 fee recipient. The deployed legacy WASM (20acea4875ad1fa39b538e922f2561b5df7685cafe871958e87693e6d259b9c3)
// takes an explicit fee address, unlike current main-v2. Independently verified in successful Testnet
// releases (44d9285d6e8476ddf2b52db4a7526b9ae4fff1f041827e421f31dd880c8d0039 and
// f278b5b00677dafdaaac18ac8c1f0b53d21384899f3048ec869652213438ba28), and by read-only RPC simulation.
// Never accept an arbitrary recipient from an upstream response.
export const TW_TESTNET_LEGACY_FEE_ADDRESS = 'GDDL743M3SOW6GN4HOAKU5ACA7QN36ERFBXNHY5BS7HOR2DPOSGMRCYF';

export const ACTION_FUNCTIONS = Object.freeze({
  deploy: DEPLOY_FN,
  fund: 'fund_escrow',
  deliver: 'change_milestone_status',
  approve_release: 'approve_and_release_milestones',
  dispute: 'dispute_escrow',
});

export function usdcContractId(issuer, passphrase = Networks.TESTNET) {
  return new Asset('USDC', issuer).contractId(passphrase);
}

/** Address the factory will deploy to: contract id preimage "from address" (factory, salt). */
export function predictContractId(factory, salt, passphrase = Networks.TESTNET) {
  const preimage = xdr.HashIdPreimage.envelopeTypeContractId(new xdr.HashIdPreimageContractId({
    networkId: hash(Buffer.from(passphrase)),
    contractIdPreimage: xdr.ContractIdPreimage.contractIdPreimageFromAddress(new xdr.ContractIdPreimageFromAddress({
      address: Address.fromString(factory).toScAddress(), salt,
    })),
  }));
  return StrKey.encodeContract(hash(preimage.toXDR()));
}

const fail = reason => ({ ok: false, reason });
const native = value => { try { return scValToNative(value); } catch { return undefined; } };
const sameList = (list, expected) => Array.isArray(list) && list.length === expected.length && list.every((v, i) => v === expected[i]);

function invocationOf(contractFn) {
  return {
    contract: Address.fromScAddress(contractFn.contractAddress()).toString(),
    fn: contractFn.functionName().toString(),
    args: contractFn.args(),
  };
}

/** Compares a decoded Escrow struct (snake_case keys, as stored on-chain) with what AYNQORA expects. */
export function escrowStructMatches(escrow, { row, roles, payer, usdcContract, initial }) {
  if (!escrow || typeof escrow !== 'object') return false;
  const r = escrow.roles || {};
  const milestones = escrow.milestones;
  const ok = escrow.engagement_id === row.id &&
    escrow.amount === decimalToStroops(row.amount_text ?? row.amount) &&
    escrow.platform_fee === 0 &&
    escrow.trustline?.address === usdcContract &&
    sameList(r.approvers, [payer]) && sameList(r.release_signers, [payer]) &&
    sameList(r.service_providers, [row.merchant_address]) && r.receiver === row.merchant_address &&
    r.platform === roles.platform && r.admin === roles.admin && sameList(r.dispute_resolvers, [roles.resolver]) &&
    (r.observers === undefined || sameList(r.observers, [])) &&
    Array.isArray(milestones) && milestones.length === 1 && milestones[0]?.approvals?.target === 1;
  if (!ok) return false;
  if (!initial) return true;
  return escrow.released === false && escrow.dispute?.is_disputed === false && escrow.dispute?.resolved === false &&
    milestones[0].approvals.approval_count === 0;
}

function checkArgs(action, inv, ctx) {
  const args = inv.args.map(native);
  const { signer, row, expected } = ctx;
  const amount = decimalToStroops(row.amount_text ?? row.amount);
  switch (action) {
    case 'deploy': {
      if (!ctx.config.factories.includes(inv.contract)) return 'factory_not_allowed';
      if (args.length !== 6 || args[0] !== signer || args[3] !== INIT_FN) return 'bad_args';
      const [wasmHash, salt] = [inv.args[1], inv.args[2]];
      if (wasmHash.switch().name !== 'scvBytes' || wasmHash.bytes().length !== 32) return 'bad_args';
      if (ctx.config.wasmHashes.length && !ctx.config.wasmHashes.includes(wasmHash.bytes().toString('hex'))) return 'wasm_not_allowed';
      if (salt.switch().name !== 'scvBytes' || salt.bytes().length !== 32) return 'bad_args';
      if (predictContractId(inv.contract, salt.bytes()) !== expected.contractId) return 'contract_id_mismatch';
      const init = args[4];
      if (!Array.isArray(init) || init.length !== 1) return 'bad_args';
      if (!escrowStructMatches(init[0], { row, roles: ctx.config, payer: signer, usdcContract: ctx.config.usdcContract, initial: true })) {
        return 'escrow_mismatch';
      }
      return null;
    }
    case 'fund':
      if (inv.contract !== row.contract_id || args.length !== 3 || args[0] !== signer || args[2] !== amount) return 'bad_args';
      if (!escrowStructMatches(args[1], { row, roles: ctx.roles, payer: row.payer_address, usdcContract: ctx.config.usdcContract })) return 'escrow_mismatch';
      return null;
    case 'approve_release': {
      if (inv.contract !== row.contract_id || args[0] !== signer ||
          inv.args[0]?.switch().name !== 'scvAddress') return 'bad_args';
      // Beta Testnet legacy ABI: signer, explicit protocol fee recipient, milestone indices.
      // Current ABI: signer, milestone indices (fee recipient fixed by contract).
      const legacy = args.length === 3;
      if (legacy) {
        if (row.network !== 'testnet' || inv.args[1].switch().name !== 'scvAddress' ||
            args[1] !== TW_TESTNET_LEGACY_FEE_ADDRESS) return 'fee_recipient_mismatch';
      } else if (args.length !== 2) return 'bad_args';
      const indices = inv.args[legacy ? 2 : 1];
      if (indices.switch().name !== 'scvVec' || !indices.vec() ||
          indices.vec().length !== 1 || indices.vec()[0].switch().name !== 'scvU32' ||
          indices.vec()[0].u32() !== 0) return 'bad_args';
      return null;
    }
    case 'deliver': {
      if (inv.contract !== row.contract_id || args.length !== 2 || args[1] !== signer) return 'bad_args';
      const updates = args[0];
      if (!Array.isArray(updates) || updates.length !== 1) return 'bad_args';
      const u = updates[0] || {};
      const evidence = u.new_evidence ?? null;
      if (u.milestone_index !== 0 || u.new_status !== MILESTONE_DONE || evidence !== (expected.evidence ?? null)) return 'bad_args';
      return null;
    }
    case 'dispute':
      if (inv.contract !== row.contract_id || args.length !== 2 || args[0] !== signer || args[1] !== expected.reason) return 'bad_args';
      return null;
    default:
      return 'unknown_action';
  }
}

function sameInvocation(a, b) {
  return a.contract === b.contract && a.fn === b.fn && a.args.length === b.args.length &&
    a.args.every((arg, i) => arg.toXDR('base64') === b.args[i].toXDR('base64'));
}

/** Allowed sub-invocations under the signer's root authorization, per action. */
function checkSubInvocations(action, subs, ctx, root) {
  const decoded = [];
  for (const sub of subs) {
    if (sub.subInvocations().length) return 'auth_tree_too_deep';
    const fn = sub.function();
    if (fn.switch().name !== 'sorobanAuthorizedFunctionTypeContractFn') return 'auth_not_contract_call';
    decoded.push(invocationOf(fn.contractFn()));
  }
  if (action === 'fund') {
    // Exactly one USDC transfer from the payer to the escrow contract for the stored amount, and nothing else.
    if (decoded.length !== 1) return 'auth_tree_mismatch';
    const t = decoded[0];
    const args = t.args.map(native);
    const amount = decimalToStroops(ctx.row.amount_text ?? ctx.row.amount);
    if (t.contract !== ctx.config.usdcContract || t.fn !== 'transfer' || args.length !== 3 ||
        args[0] !== ctx.signer || args[1] !== ctx.row.contract_id || args[2] !== amount) return 'auth_tree_mismatch';
    return null;
  }
  if (action === 'deploy') {
    // [a confirmar] The new escrow's initialize may appear under the signer's tree; only that exact call is tolerated.
    const init = root.args[4];
    const ok = decoded.every(d => d.contract === ctx.expected.contractId && d.fn === INIT_FN &&
      d.args.length === 1 && init.switch().name === 'scvVec' && init.vec().length === 1 &&
      d.args[0].toXDR('base64') === init.vec()[0].toXDR('base64'));
    return decoded.length <= 1 && ok ? null : 'auth_tree_mismatch';
  }
  return decoded.length === 0 ? null : 'auth_tree_mismatch';
}

/**
 * Inspects an unsigned TW transaction for one action.
 * ctx = { action, signer, row, config, roles, expected: { txHash, contractId?, reason?, evidence? }, now }.
 * Returns { ok: true, hash, bodyLength } or { ok: false, reason }.
 */
export function inspectEscrowTransaction(unsignedXdr, ctx) {
  let envelope;
  let tx;
  try {
    envelope = xdr.TransactionEnvelope.fromXDR(unsignedXdr, 'base64');
    tx = TransactionBuilder.fromXDR(unsignedXdr, Networks.TESTNET);
  } catch {
    return fail('malformed_xdr');
  }
  if (tx instanceof FeeBumpTransaction || envelope.switch().name !== 'envelopeTypeTx') return fail('unsupported_envelope');
  // Canonical encoding only: the signed XDR is later compared byte for byte with this body.
  if (envelope.toXDR('base64') !== unsignedXdr) return fail('malformed_xdr');
  if (envelope.v1().signatures().length !== 0) return fail('already_signed');
  const txHash = tx.hash().toString('hex');
  if (txHash !== ctx.expected.txHash) return fail('hash_mismatch');
  if (tx.source !== ctx.signer) return fail('source_mismatch');
  if (tx.extraSigners && tx.extraSigners.length) return fail('extra_signers');
  if (!/^\d+$/.test(String(tx.fee)) || BigInt(tx.fee) > MAX_FEE_STROOPS) return fail('fee_too_high');

  const bounds = tx.timeBounds;
  const nowSeconds = Math.floor(ctx.now / 1000);
  if (!bounds || !/^\d+$/.test(bounds.maxTime) || !/^\d+$/.test(bounds.minTime)) return fail('missing_timebounds');
  const maxTime = Number(bounds.maxTime);
  if (maxTime === 0 || maxTime <= nowSeconds || maxTime > nowSeconds + MAX_VALIDITY_SECONDS + CLOCK_SKEW_SECONDS) return fail('bad_timebounds');
  if (Number(bounds.minTime) > nowSeconds + CLOCK_SKEW_SECONDS) return fail('bad_timebounds');

  if (tx.operations.length !== 1) return fail('operation_count');
  const op = tx.operations[0];
  if (op.type !== 'invokeHostFunction') return fail('operation_type');
  if (op.source !== undefined && op.source !== ctx.signer) return fail('operation_source');
  if (op.func.switch().name !== 'hostFunctionTypeInvokeContract') return fail('host_function_type');
  const inv = invocationOf(op.func.invokeContract());
  if (inv.fn !== ACTION_FUNCTIONS[ctx.action]) return fail('function_mismatch');
  const argError = checkArgs(ctx.action, inv, ctx);
  if (argError) return fail(argError);

  // Authorization: source-account credentials only, exactly one root equal to the operation itself.
  const auth = op.auth || [];
  if (auth.length !== 1) return fail('auth_count');
  const entry = auth[0];
  if (entry.credentials().switch().name !== 'sorobanCredentialsSourceAccount') return fail('auth_credentials');
  const root = entry.rootInvocation();
  if (root.function().switch().name !== 'sorobanAuthorizedFunctionTypeContractFn') return fail('auth_not_contract_call');
  if (!sameInvocation(invocationOf(root.function().contractFn()), inv)) return fail('auth_root_mismatch');
  const subError = checkSubInvocations(ctx.action, root.subInvocations(), ctx, inv);
  if (subError) return fail(subError);

  const bytes = Buffer.from(unsignedXdr, 'base64');
  return { ok: true, hash: txHash, bodyLength: bytes.length - 4 };
}
