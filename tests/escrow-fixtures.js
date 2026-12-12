// Shared fixtures for the escrow tests (not a test file: the runner only picks *.test.js).
// IMPORTANT: Trustless Work responses below are FIXTURES written from the official v2 docs
// (https://docs.trustlesswork.com/trustless-work/v2-en/api-rest/, read 2026-12-10) and from the public contract
// source (Trustless-Work/trustlesswork-smart-contract-stellar, branch single-release-main-v2-cctp, read 2026-12-11).
// They were NOT captured from the real API: no API key or network call was used. Transactions are built with
// @stellar/stellar-sdk so they have the real Soroban layout (operation, arguments and authorization tree).
import { generateKeyPairSync, sign as cryptoSign } from 'node:crypto';
import {
  Account, Address, Asset, Keypair, Networks, Operation, StrKey, Transaction, TransactionBuilder, nativeToScVal, xdr,
} from '@stellar/stellar-sdk';
import { encodeStellarPublicKey } from '../api/_lib/wallet-ownership.js';
import { predictContractId, usdcContractId } from '../api/_lib/escrow-tx.js';
import { txHashOfBody } from '../api/_lib/stellar-xdr.js';

export const ISSUER = 'GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5';
export const USDC_SAC = usdcContractId(ISSUER);
export const MERCHANT_USER = '11111111-1111-4111-8111-111111111111';
export const PAYER_USER = '22222222-2222-4222-8222-222222222222';
export const OTHER_USER = '33333333-3333-4333-8333-333333333333';
export const ESCROW_ID = '44444444-4444-4444-8444-444444444444';
export const INTENT_ID = '55555555-5555-4555-8555-555555555555';
export const FACTORY = StrKey.encodeContract(Buffer.alloc(32, 7));
export const WASM_HASH = Buffer.alloc(32, 9);
export const SALT = Buffer.alloc(32, 3);
export const CONTRACT = predictContractId(FACTORY, SALT);
export const NOW = Date.parse('2026-12-10T12:00:00.000Z');
export const AMOUNT = 50000000n; // 5 USDC in stroops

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
export const stranger = makeWallet();

export const ENV = Object.freeze({
  TRUSTLESS_WORK_API_KEY: 'testkeyid.testkeysecret-not-real',
  AYNQORA_ESCROW_PLATFORM_ADDRESS: platform.address,
  AYNQORA_ESCROW_ADMIN_ADDRESS: admin.address,
  AYNQORA_ESCROW_RESOLVER_ADDRESS: resolver.address,
  AYNQORA_ESCROW_FACTORY_CONTRACTS: FACTORY,
  SUPABASE_URL: 'https://valid-project.supabase.co',
  SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_abcdefghijklmnopqrstuvwxyz',
  SUPABASE_SERVICE_ROLE_KEY: 'sb_secret_' + 'z'.repeat(30),
});

// ---- ScVal helpers (struct fields are symbol-keyed maps, sorted, as soroban-sdk encodes #[contracttype]) ----
const sym = s => xdr.ScVal.scvSymbol(s);
const str = s => xdr.ScVal.scvString(s);
const u32 = n => xdr.ScVal.scvU32(n);
const bool = b => xdr.ScVal.scvBool(b);
const vec = items => xdr.ScVal.scvVec(items);
const addr = a => Address.fromString(a).toScVal();
const i128 = n => nativeToScVal(n, { type: 'i128' });
const bytes = b => xdr.ScVal.scvBytes(b);
const map = obj => xdr.ScVal.scvMap(Object.keys(obj).sort().map(key => new xdr.ScMapEntry({ key: sym(key), val: obj[key] })));

export function escrowScVal({ payerAddress = payer.address, amount = AMOUNT, receiver = merchant.address, overrides = {} } = {}) {
  return map({
    engagement_id: str(ESCROW_ID), title: str('AYNQORA: Pedido 001'), description: str('AYNQORA Testnet escrow'),
    amount: i128(amount), platform_fee: u32(0), receiver_memo: u32(0), released: bool(false),
    dispute: map({ is_disputed: bool(false), reason: str(''), resolved: bool(false) }),
    trustline: map({ address: addr(USDC_SAC) }),
    milestones: vec([map({
      description: str('Entrega del pedido'), status: str('pending'), evidence: str(''),
      approvals: map({ target: u32(1), approval_count: u32(0), approved_by: vec([]) }),
    })]),
    roles: map({
      approvers: vec([addr(payerAddress)]), service_providers: vec([addr(merchant.address)]), platform: addr(platform.address),
      release_signers: vec([addr(payerAddress)]), dispute_resolvers: vec([addr(resolver.address)]), receiver: addr(receiver),
      admin: addr(admin.address), observers: vec([]),
    }),
    ...overrides,
  });
}

const invokeArgs = (contract, fn, args) => new xdr.InvokeContractArgs({
  contractAddress: Address.fromString(contract).toScAddress(), functionName: fn, args,
});
const authInvocation = (contract, fn, args, subs = []) => new xdr.SorobanAuthorizedInvocation({
  function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(invokeArgs(contract, fn, args)),
  subInvocations: subs,
});

/** Default (honest) invocation for each action, as TW v2 would build it. */
export function honestCall(action, { signer, amount = AMOUNT, reason = 'No llego', evidence = null } = {}) {
  switch (action) {
    case 'deploy': {
      const escrow = escrowScVal({ payerAddress: signer });
      return {
        contract: FACTORY, fn: 'tw_new_single_release_escrow',
        args: [addr(signer), bytes(WASM_HASH), bytes(SALT), sym('initialize_escrow'), vec([escrow]), vec([addr(FACTORY), bytes(WASM_HASH)])],
        subs: [],
      };
    }
    case 'fund':
      return {
        contract: CONTRACT, fn: 'fund_escrow', args: [addr(signer), escrowScVal(), i128(amount)],
        subs: [authInvocation(USDC_SAC, 'transfer', [addr(signer), addr(CONTRACT), i128(amount)])],
      };
    case 'approve_release':
      return { contract: CONTRACT, fn: 'approve_and_release_milestones', args: [addr(signer), vec([u32(0)])], subs: [] };
    case 'deliver':
      return {
        contract: CONTRACT, fn: 'change_milestone_status',
        args: [vec([map({ milestone_index: u32(0), new_status: str('completed'), new_evidence: evidence ? str(evidence) : xdr.ScVal.scvVoid() })]), addr(signer)],
        subs: [],
      };
    case 'dispute':
      return { contract: CONTRACT, fn: 'dispute_escrow', args: [addr(signer), str(reason)], subs: [] };
    default:
      throw new Error('unknown action ' + action);
  }
}

/**
 * Builds an unsigned TW-like transaction. Hostile knobs: call (override contract/fn/args/subs), extraOps, opSource,
 * fee, maxTime (seconds; 0 = infinite), noTimebounds, addressCredentials, authRoot (separate root), authEntries.
 * Returns { xdr, hash, body }.
 */
export function buildTwTx(action, signer, opts = {}) {
  const call = { ...honestCall(action, { signer, ...opts.callArgs }), ...opts.call };
  const root = opts.authRoot || authInvocation(call.contract, call.fn, call.args, call.subs);
  const credentials = opts.addressCredentials
    ? xdr.SorobanCredentials.sorobanCredentialsAddress(new xdr.SorobanAddressCredentials({
      address: Address.fromString(signer).toScAddress(), nonce: xdr.Int64.fromString('1'), signatureExpirationLedger: 100, signature: xdr.ScVal.scvVoid(),
    }))
    : xdr.SorobanCredentials.sorobanCredentialsSourceAccount();
  const auth = opts.authEntries || [new xdr.SorobanAuthorizationEntry({ credentials, rootInvocation: root })];
  const op = Operation.invokeHostFunction({
    func: xdr.HostFunction.hostFunctionTypeInvokeContract(invokeArgs(call.contract, call.fn, call.args)),
    auth, ...(opts.opSource ? { source: opts.opSource } : {}),
  });
  const maxTime = opts.maxTime ?? Math.floor(NOW / 1000) + 300;
  const builder = new TransactionBuilder(new Account(signer, '100'), {
    fee: String(opts.fee ?? 500000), networkPassphrase: Networks.TESTNET, timebounds: { minTime: 0, maxTime },
  });
  if (opts.preOps) for (const extra of opts.preOps) builder.addOperation(extra);
  builder.addOperation(op);
  for (const extra of opts.extraOps || []) builder.addOperation(extra);
  let tx = builder.build();
  if (opts.noTimebounds) {
    const env = tx.toEnvelope();
    env.v1().tx().cond(xdr.Preconditions.precondNone());
    tx = new Transaction(env.toXDR('base64'), Networks.TESTNET);
  }
  const base64 = tx.toEnvelope().toXDR('base64');
  return { xdr: base64, hash: tx.hash().toString('hex'), body: Buffer.from(base64, 'base64').subarray(0, -4) };
}

export function feeBumped(inner) {
  const tx = new Transaction(inner.xdr, Networks.TESTNET);
  const bump = TransactionBuilder.buildFeeBumpTransaction(Keypair.random(), '1000000', tx, Networks.TESTNET);
  return { xdr: bump.toEnvelope().toXDR('base64'), hash: bump.hash().toString('hex') };
}

export const ops = {
  setOptions: source => Operation.setOptions({ source, masterWeight: 0 }),
  accountMerge: source => Operation.accountMerge({ source, destination: stranger.address }),
  payment: source => Operation.payment({ source, destination: stranger.address, asset: new Asset('USDC', ISSUER), amount: '5' }),
};

/** Back-compat helper: an honest unsigned transaction for `action` signed later by `wallet`. */
export function unsignedXdr(wallet, action = 'fund') {
  return buildTwTx(action, wallet.address);
}

/** Signs the envelope body with `wallet` (decorated signature: hint | len 64 | sig over the tx hash). */
export function signXdr(unsigned, wallet, { bodyOverride } = {}) {
  const body = bodyOverride || unsigned.body;
  const hashBytes = Buffer.from(unsigned.hash, 'hex');
  const signature = cryptoSign(null, bodyOverride ? Buffer.from(txHashOfBody(body), 'hex') : hashBytes, wallet.privateKey);
  const block = Buffer.concat([wallet.raw.subarray(28, 32), Buffer.from([0, 0, 0, 64]), signature]);
  return Buffer.concat([body, Buffer.from([0, 0, 0, 1]), block]).toString('base64');
}

export function escrowRow(overrides = {}) {
  return {
    id: ESCROW_ID, user_id: MERCHANT_USER, merchant_address: merchant.address, amount_text: '5.0000000',
    asset_code: 'USDC', asset_issuer: ISSUER, concept: 'Pedido 001', platform_fee_pct: 0, status: 'draft',
    network: 'testnet', payer_address: null, payer_user_id: null, contract_id: null, expected_payer_address: null,
    platform_address: null, admin_address: null, resolver_address: null,
    expires_at: new Date(NOW + 86400000).toISOString(), last_synced_at: null, ...overrides,
  };
}

export function fundedRow(overrides = {}) {
  return escrowRow({
    status: 'funded', contract_id: CONTRACT, payer_address: payer.address, payer_user_id: PAYER_USER,
    platform_address: platform.address, admin_address: admin.address, resolver_address: resolver.address, ...overrides,
  });
}

/** On-chain read fixture shaped like SingleReleaseV2EscrowResponse (docs: get-escrow). */
export function onchainEscrow(overrides = {}) {
  const base = {
    type: 'single-release-v2', contractId: CONTRACT, contractBaseId: 'base', engagementId: ESCROW_ID,
    title: 'AYNQORA: Pedido 001', description: 'AYNQORA Testnet escrow', amount: 5, balance: 0, platformFee: 0, receiverMemo: 0,
    trustline: { address: ISSUER, contractId: USDC_SAC, symbol: 'USDC' },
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

/** Soroban RPC simulateTransaction result carrying an i128 balance. */
export function sorobanBalance(stroops) {
  return { jsonrpc: '2.0', id: 1, result: { results: [{ xdr: i128(stroops).toXDR('base64'), auth: [] }], latestLedger: 1 } };
}

export const problem = (status, code, traceId = 'trace-123') => ({
  type: 'https://docs.trustlesswork.com/x', title: 'Problem', status, code, detail: 'secret upstream detail', traceId,
});

export function jsonResponse(status, data) {
  const text = JSON.stringify(data);
  return { ok: status >= 200 && status < 300, status, json: async () => JSON.parse(text), text: async () => text };
}
