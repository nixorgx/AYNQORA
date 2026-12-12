// Pure escrow rules (no I/O): configuration, authorization per action, Trustless Work payloads built from
// the DATABASE row (never from the client body), validation of the on-chain escrow and status derivation.
// Decisions approved in docs/TRUSTLESS_WORK_PLAN.md: TW API v2 beta, single-release with ONE milestone,
// payer deploys and funds, manual arbitration from the TW backoffice (no resolve/withdraw here),
// Testnet USDC only, platform fee 0 %.
import { Asset, Networks } from '@stellar/stellar-sdk';
import { isOwnershipKey, isUuid, isValidStellarPublicKey } from './wallet-ownership.js';

// Same issuer as src/utils.js USDC_TESTNET_ISSUER (Circle USDC on Testnet); a test asserts they stay equal.
// Kept local so the serverless bundle does not pull browser modules. USDC_ISSUER overrides it, like the build.
export const USDC_TESTNET_ISSUER = 'GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5';
export const TW_DEFAULT_URL = 'https://beta.api.trustlesswork.com';
// Only the v2 beta (Testnet) is allowed: v1 hosts use other routes/credentials and api.* is Mainnet.
export const TW_ALLOWED_URLS = Object.freeze([TW_DEFAULT_URL]);
export const PLATFORM_FEE_PCT = 0;
export const USDC_CODE = 'USDC';
export const STROOPS_PER_UNIT = 10_000_000n;
export const MAX_ESCROW_AMOUNT_STROOPS = 1_000_000n * STROOPS_PER_UNIT;
export const MAX_REASON_LENGTH = 500;
export const MILESTONE_DONE = 'completed';

export const ACTIONS = Object.freeze(['deploy', 'fund', 'deliver', 'approve_release', 'dispute']);
export const STATUSES = Object.freeze([
  'draft', 'awaiting_funding', 'funded', 'delivered', 'released', 'disputed', 'resolved', 'cancelled', 'tampered',
]);
export const TERMINAL_STATUSES = Object.freeze(['released', 'resolved', 'cancelled', 'tampered']);

// Mirrors public.ayn_escrow_transition_allowed in the migration. The chain is authoritative, so a sync may
// skip intermediate states it never observed (e.g. awaiting_funding -> released), but never go backwards.
export const TRANSITIONS = Object.freeze({
  draft: ['awaiting_funding', 'cancelled'],
  awaiting_funding: ['funded', 'delivered', 'released', 'disputed', 'resolved', 'tampered'],
  funded: ['delivered', 'released', 'disputed', 'resolved', 'tampered'],
  delivered: ['released', 'disputed', 'resolved', 'tampered'],
  disputed: ['resolved', 'tampered'],
  released: [], resolved: [], cancelled: [], tampered: [],
});

const API_KEY_PATTERN = /^[\x21-\x7e]{16,512}$/;
const CONTRACT_PATTERN = /^C[A-Z2-7]{55}$/;
const DECIMAL_PATTERN = /^(?:0|[1-9]\d{0,9})(?:\.\d{1,7})?$/;
// Control characters (C0, DEL, C1), zero-width and bidi marks, line/paragraph separators and BOM are rejected.
const UNSAFE_RANGES = [[0x00, 0x1f], [0x7f, 0x9f], [0x200b, 0x200f], [0x2028, 0x2029], [0x202a, 0x202e], [0x2066, 0x2069], [0xfeff, 0xfeff]];
const UNSAFE_TEXT = new RegExp('[' + UNSAFE_RANGES.map(([a, b]) => String.fromCharCode(a) + '-' + String.fromCharCode(b)).join('') + ']', 'u');

export function isTransitionAllowed(from, to) {
  if (from === to) return STATUSES.includes(from);
  return (TRANSITIONS[from] || []).includes(to);
}

export function isContractId(value) { return CONTRACT_PATTERN.test(String(value || '')); }

/** Exact decimal string (<= 7 decimals) to stroops BigInt, or null. */
export function decimalToStroops(value) {
  const text = String(value ?? '').trim();
  if (!DECIMAL_PATTERN.test(text)) return null;
  const [whole, fraction = ''] = text.split('.');
  return BigInt(whole) * STROOPS_PER_UNIT + BigInt(fraction.padEnd(7, '0'));
}

/** JSON number from TW (human units) to stroops BigInt, or null when not a finite non-negative value. */
export function numberToStroops(value) {
  if (typeof value === 'string') return decimalToStroops(value);
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 1e9) return null;
  const scaled = Math.round(value * 1e7);
  if (Math.abs(scaled - value * 1e7) > 1e-3) return null; // more than 7 decimals: refuse
  return BigInt(scaled);
}

export function stroopsToDecimal(stroops) {
  const whole = stroops / STROOPS_PER_UNIT;
  const fraction = (stroops % STROOPS_PER_UNIT).toString().padStart(7, '0').replace(/0+$/, '');
  return fraction ? `${whole}.${fraction}` : whole.toString();
}

export function cleanFreeText(value, max = MAX_REASON_LENGTH) {
  if (typeof value !== 'string') return null;
  const text = value.trim();
  if (!text || text.length > max || UNSAFE_TEXT.test(text)) return null;
  return text;
}

/**
 * Reads escrow configuration. Returns { enabled: false, reason } when the feature flag is off
 * (no TRUSTLESS_WORK_API_KEY) or the configuration is invalid; the endpoints then answer 503.
 */
export function escrowConfig(env = process.env) {
  const apiKey = String(env.TRUSTLESS_WORK_API_KEY || '');
  if (!apiKey) return { enabled: false, reason: 'disabled' };
  if (!API_KEY_PATTERN.test(apiKey)) return { enabled: false, reason: 'invalid_api_key' };
  const baseUrl = String(env.TRUSTLESS_WORK_API_URL || TW_DEFAULT_URL).replace(/\/$/, '');
  if (!TW_ALLOWED_URLS.includes(baseUrl)) return { enabled: false, reason: 'invalid_api_url' };
  const platform = String(env.AYNQORA_ESCROW_PLATFORM_ADDRESS || '').trim();
  const admin = String(env.AYNQORA_ESCROW_ADMIN_ADDRESS || '').trim();
  const resolver = String(env.AYNQORA_ESCROW_RESOLVER_ADDRESS || '').trim();
  if (![platform, admin, resolver].every(isValidStellarPublicKey)) return { enabled: false, reason: 'invalid_role_address' };
  // TW: admin distinct from every role; dispute resolver distinct from platform (and from payer/merchant).
  if (new Set([platform, admin, resolver]).size !== 3) return { enabled: false, reason: 'overlapping_roles' };
  const issuer = String(env.USDC_ISSUER || USDC_TESTNET_ISSUER).trim();
  if (!isValidStellarPublicKey(issuer)) return { enabled: false, reason: 'invalid_usdc_issuer' };
  // Allowlist of TW factory contracts a deploy may invoke (not documented by TW: [a confirmar]). Required: fail closed.
  const factories = splitList(env.AYNQORA_ESCROW_FACTORY_CONTRACTS);
  if (!factories.length || !factories.every(isContractId)) return { enabled: false, reason: 'invalid_factory_allowlist' };
  // Optional allowlist of escrow WASM hashes (hex). Empty = not enforced.
  const wasmHashes = splitList(env.AYNQORA_ESCROW_WASM_HASHES).map(h => h.toLowerCase());
  if (!wasmHashes.every(h => /^[a-f0-9]{64}$/.test(h))) return { enabled: false, reason: 'invalid_wasm_allowlist' };
  return {
    enabled: true, apiKey, baseUrl, platform, admin, resolver, issuer, feePct: PLATFORM_FEE_PCT,
    usdcContract: new Asset(USDC_CODE, issuer).contractId(Networks.TESTNET), factories, wasmHashes,
  };
}

function splitList(value) {
  return String(value || '').split(',').map(item => item.trim()).filter(Boolean);
}

/** Roles AYNQORA expects on-chain for a row: the ones stored when the contract was linked, else the environment. */
export function rowRoles(row, config) {
  return {
    platform: row.platform_address || config.platform,
    admin: row.admin_address || config.admin,
    resolver: row.resolver_address || config.resolver,
  };
}

/** True when the roles stored in the row differ from the current environment (configuration drift, not tampering). */
export function hasRoleDrift(row, config) {
  const roles = rowRoles(row, config);
  return roles.platform !== config.platform || roles.admin !== config.admin || roles.resolver !== config.resolver;
}

/** Validates the JSON body of /api/escrow-action. Returns { ok, value } or { ok: false }. */
export function parseActionBody(body) {
  const escrowId = String(body?.escrowId || '');
  const action = String(body?.action || '');
  const signer = String(body?.signer || '').trim();
  if (!isUuid(escrowId) || !ACTIONS.includes(action) || !isOwnershipKey(signer)) return { ok: false };
  const value = { escrowId: escrowId.toLowerCase(), action, signer };
  if (action === 'dispute') {
    const reason = cleanFreeText(body?.reason);
    if (!reason) return { ok: false };
    value.reason = reason;
  }
  if (action === 'deliver' && body?.evidence !== undefined && body?.evidence !== '') {
    const evidence = cleanFreeText(body.evidence);
    if (!evidence) return { ok: false };
    value.evidence = evidence;
  }
  return { ok: true, value };
}

/**
 * Checks that a stored escrow row is internally consistent with the server configuration.
 * The DB constraints enforce the same, this is defense in depth before money moves.
 */
export function checkRow(row, config) {
  if (!row || typeof row !== 'object') return { ok: false, status: 404, reason: 'not_found' };
  if (row.network !== 'testnet' || row.asset_code !== USDC_CODE || row.asset_issuer !== config.issuer) {
    return { ok: false, status: 409, reason: 'asset_mismatch' };
  }
  const amount = decimalToStroops(row.amount_text ?? row.amount);
  if (amount === null || amount <= 0n || amount > MAX_ESCROW_AMOUNT_STROOPS) return { ok: false, status: 409, reason: 'bad_amount' };
  if (!isValidStellarPublicKey(row.merchant_address)) return { ok: false, status: 409, reason: 'bad_merchant' };
  if (!STATUSES.includes(row.status)) return { ok: false, status: 409, reason: 'bad_status' };
  return { ok: true, amount };
}

/**
 * Role check per action. ctx = { action, userId, signer, row, config, now, merchantVerified }.
 * Returns { ok: true } or { ok: false, status, reason }.
 */
export function authorizeAction({ action, userId, signer, row, config, now = Date.now(), merchantVerified }) {
  const base = checkRow(row, config);
  if (!base.ok) return base;
  // The merchant wallet must be verified when the merchant's address is put into roles (deploy) or signs (deliver).
  // The migration also forbids unlinking a wallet that backs an open escrow (trigger ayn_wallet_escrow_guard).
  if ((action === 'deploy' || action === 'deliver') && !merchantVerified) return { ok: false, status: 409, reason: 'merchant_unverified' };
  if (action !== 'deploy' && hasRoleDrift(row, config)) return { ok: false, status: 409, reason: 'config_drift' };
  const isOwner = userId === row.user_id;
  const isPayer = Boolean(row.payer_user_id) && userId === row.payer_user_id && signer === row.payer_address;
  const deny = reason => ({ ok: false, status: 403, reason });
  const wrongState = { ok: false, status: 409, reason: 'invalid_state' };
  switch (action) {
    case 'deploy': {
      if (row.status !== 'draft' || row.contract_id) return wrongState;
      const expiry = Date.parse(row.expires_at);
      if (!Number.isFinite(expiry) || expiry <= now) return { ok: false, status: 409, reason: 'expired' };
      if (isOwner) return deny('merchant_cannot_pay');
      if ([row.merchant_address, config.platform, config.admin, config.resolver].includes(signer)) return deny('signer_not_allowed');
      if (row.expected_payer_address && signer !== row.expected_payer_address) return deny('not_expected_payer');
      return { ok: true };
    }
    case 'fund':
      if (row.status !== 'awaiting_funding') return wrongState;
      return isPayer ? { ok: true } : deny('not_payer');
    case 'approve_release':
      if (!['funded', 'delivered'].includes(row.status)) return wrongState;
      return isPayer ? { ok: true } : deny('not_payer');
    case 'deliver':
      if (row.status !== 'funded') return wrongState;
      return isOwner && signer === row.merchant_address ? { ok: true } : deny('not_merchant');
    case 'dispute':
      if (!['funded', 'delivered'].includes(row.status)) return wrongState;
      if (isPayer || (isOwner && signer === row.merchant_address)) return { ok: true };
      return deny('not_party');
    default:
      return { ok: false, status: 400, reason: 'unknown_action' };
  }
}

/** TW v2 path for an action (all confirmed to exist on beta.api: 401 without key, unknown paths give 404). */
export const ACTION_PATHS = Object.freeze({
  deploy: '/escrow/single-release/v2/deploy',
  fund: '/escrow/single-release/v2/fund',
  deliver: '/escrow/single-release/v2/change-milestone-status',
  approve_release: '/escrow/single-release/v2/approve-and-release-milestones',
  dispute: '/escrow/single-release/v2/dispute',
});

export function escrowTitle(row) {
  const concept = cleanFreeText(row.concept || '', 90);
  return concept ? `AYNQORA: ${concept}` : 'AYNQORA escrow';
}

/** Builds the TW request body from the DB row and server config only. `extra` carries validated reason/evidence. */
export function buildActionPayload(action, { row, config, signer, extra = {} }) {
  const amount = Number(stroopsToDecimal(decimalToStroops(row.amount_text ?? row.amount)));
  switch (action) {
    case 'deploy':
      return {
        signer,
        engagementId: row.id,
        title: escrowTitle(row),
        description: `AYNQORA Testnet escrow ${row.id}`,
        roles: {
          approvers: [signer], serviceProviders: [row.merchant_address], platform: config.platform,
          releaseSigners: [signer], disputeResolvers: [config.resolver], receiver: row.merchant_address,
          admin: config.admin, observers: [],
        },
        amount,
        platformFee: config.feePct,
        milestones: [{ description: 'Entrega del pedido', approvalsTarget: 1 }],
        trustline: { symbol: USDC_CODE, address: config.issuer },
      };
    case 'fund':
      return { contractId: row.contract_id, signer, amount };
    case 'deliver': {
      const update = { index: 0, newStatus: MILESTONE_DONE };
      if (extra.evidence) update.newEvidence = extra.evidence;
      return { contractId: row.contract_id, serviceProvider: signer, updates: [update] };
    }
    case 'approve_release':
      return { contractId: row.contract_id, signer, milestoneIndexes: [0] };
    case 'dispute':
      return { contractId: row.contract_id, signer, reason: extra.reason };
    default:
      throw new Error('unknown_action');
  }
}

const sameList = (list, expected) => Array.isArray(list) && list.length === expected.length && list.every((v, i) => v === expected[i]);

/**
 * Validates an on-chain escrow read (GET /escrow/single-release/v2/{contractId}) against what AYNQORA expects.
 * Returns { ok: true } or { ok: false, reason }. Any mismatch means: do not link / mark tampered.
 */
export function validateOnchainEscrow(onchain, { row, config, contractId, payer }) {
  if (!onchain || typeof onchain !== 'object') return { ok: false, reason: 'malformed' };
  if (onchain.contractId !== contractId) return { ok: false, reason: 'contract_mismatch' };
  if (onchain.engagementId !== row.id) return { ok: false, reason: 'engagement_mismatch' };
  // On-chain the trustline is the USDC token contract (C...). The read API also returns `address` and `contractId`;
  // which field carries the issuer G... is [a confirmar], so both forms are accepted, but a contractId, when present,
  // must be the USDC SAC of the configured issuer.
  const trustline = onchain.trustline || {};
  const addressOk = trustline.address === config.issuer || trustline.address === config.usdcContract;
  const contractOk = !trustline.contractId || trustline.contractId === config.usdcContract;
  if (trustline.symbol !== USDC_CODE || !addressOk || !contractOk) return { ok: false, reason: 'asset_mismatch' };
  const amount = numberToStroops(onchain.amount);
  if (amount === null || amount !== decimalToStroops(row.amount_text ?? row.amount)) return { ok: false, reason: 'amount_mismatch' };
  if (onchain.platformFee !== config.feePct) return { ok: false, reason: 'fee_mismatch' };
  const roles = onchain.roles || {};
  if (roles.receiver !== row.merchant_address || !sameList(roles.serviceProviders, [row.merchant_address])) {
    return { ok: false, reason: 'merchant_roles_mismatch' };
  }
  if (!sameList(roles.approvers, [payer]) || !sameList(roles.releaseSigners, [payer])) return { ok: false, reason: 'payer_roles_mismatch' };
  if (row.expected_payer_address && payer !== row.expected_payer_address) return { ok: false, reason: 'payer_roles_mismatch' };
  const expected = rowRoles(row, config);
  if (roles.platform !== expected.platform || roles.admin !== expected.admin || !sameList(roles.disputeResolvers, [expected.resolver])) {
    return { ok: false, reason: 'platform_roles_mismatch' };
  }
  if (roles.observers !== undefined && !sameList(roles.observers, [])) return { ok: false, reason: 'observers_present' };
  const milestones = onchain.milestones;
  if (!Array.isArray(milestones) || milestones.length !== 1 || milestones[0]?.approvals?.target !== 1) {
    return { ok: false, reason: 'milestones_mismatch' };
  }
  const dispute = onchain.dispute;
  if (!dispute || typeof dispute.isDisputed !== 'boolean' || typeof dispute.resolved !== 'boolean') return { ok: false, reason: 'malformed' };
  if (typeof onchain.released !== 'boolean') return { ok: false, reason: 'malformed' };
  return { ok: true };
}

/**
 * Derives the AYNQORA status from a VALIDATED on-chain escrow, its on-chain balance (stroops) and whether a
 * funding transaction of this escrow was confirmed successful on Horizon.
 */
/** Structured security log line. Never includes PII, secrets, XDRs or free text: only ids, reasons and hashes. */
export function securityLog(event, fields = {}) {
  const safe = {};
  for (const [key, value] of Object.entries(fields)) {
    if (typeof value === 'string' && /^[A-Za-z0-9_.:-]{1,80}$/.test(value)) safe[key] = value;
  }
  console.warn(JSON.stringify({ scope: 'escrow_security', event, ...safe }));
}

export function deriveStatus({ onchain, balance, amount, fundConfirmed }) {
  if (onchain.released) return 'released';
  if (onchain.dispute.resolved) return 'resolved';
  if (onchain.dispute.isDisputed) return 'disputed';
  if (fundConfirmed && typeof balance === 'bigint' && balance >= amount) {
    return onchain.milestones[0].status === MILESTONE_DONE ? 'delivered' : 'funded';
  }
  return 'awaiting_funding';
}

/** Minimal snapshot persisted for audit (no free text beyond the bounded dispute reason). */
export function snapshotOf(onchain, balance) {
  return {
    contractId: onchain.contractId,
    released: onchain.released,
    dispute: { isDisputed: onchain.dispute.isDisputed, resolved: onchain.dispute.resolved },
    milestoneStatus: String(onchain.milestones[0].status || '').slice(0, 40),
    approvals: Number(onchain.milestones[0].approvals?.approvalCount) || 0,
    balance: typeof balance === 'bigint' ? stroopsToDecimal(balance) : null,
  };
}

export function disputeReasonOf(onchain) {
  if (!onchain?.dispute?.isDisputed) return null;
  return cleanFreeText(String(onchain.dispute.reason || ''), MAX_REASON_LENGTH);
}

/** Fields safe to return to any authenticated caller (same as the public RPC ayn_public_escrow). */
export function publicView(row) {
  return {
    escrowId: row.id,
    status: row.status,
    contractId: row.contract_id || null,
    payerAddress: row.payer_address || null,
  };
}
