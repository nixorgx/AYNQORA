// Server-only Trustless Work (API v2 beta) client. Never imported by the browser.
// - API key only from process.env.TRUSTLESS_WORK_API_KEY (passed in via escrowConfig), sent as `x-api-key`.
// - fetch is injectable for tests; every call has a timeout and redirect: 'error'.
// - Every response is validated before use; upstream details never reach the client (TwError.publicMessage).
// Routes/fields come from https://docs.trustlesswork.com/trustless-work/v2-en/api-rest/ (checked 2026-12-10)
// and route existence was checked against beta.api.trustlesswork.com without credentials (401 vs 404).
import { ACTION_PATHS, isContractId, numberToStroops } from './escrow-rules.js';
import { isValidStellarPublicKey } from './wallet-ownership.js';

export const TW_TIMEOUT_MS = 12000;
const HASH_PATTERN = /^[a-f0-9]{64}$/;
const CODE_PATTERN = /^[A-Z0-9_]{2,80}$/;
const TRACE_PATTERN = /^[A-Za-z0-9-]{1,64}$/;
const MAX_RESPONSE_BYTES = 256 * 1024;

export class TwError extends Error {
  /** kind: unavailable | rejected | rate_limited | malformed | auth */
  constructor(kind, { status = 0, code = '', traceId = '' } = {}) {
    super('trustless_work_' + kind);
    this.kind = kind;
    this.status = status;
    this.code = CODE_PATTERN.test(code) ? code : '';
    this.traceId = TRACE_PATTERN.test(traceId) ? traceId : '';
  }
  /** HTTP status AYNQORA returns to its own client. */
  get httpStatus() {
    if (this.kind === 'rate_limited') return 429;
    if (this.kind === 'rejected') return 422;
    return 502;
  }
  /** Generic Spanish message; only the TW traceId (a correlation id, not a secret) is exposed. */
  get publicMessage() {
    const base = {
      rate_limited: 'El servicio de garantia esta ocupado. Intenta de nuevo en un minuto.',
      rejected: 'El servicio de garantia rechazo la operacion. Revisa el estado del cobro e intenta de nuevo.',
    }[this.kind] || 'El servicio de garantia no esta disponible. Intenta mas tarde.';
    return this.traceId ? `${base} (ref. ${this.traceId})` : base;
  }
}

/** Reads the body with a byte cap enforced while streaming, so an oversized response is never fully buffered. */
async function readText(response) {
  const reader = response.body?.getReader?.();
  if (!reader) {
    const text = await response.text();
    if (Buffer.byteLength(text) > MAX_RESPONSE_BYTES) throw new TwError('malformed', { status: response.status });
    return text;
  }
  const chunks = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > MAX_RESPONSE_BYTES) {
      await reader.cancel().catch(() => {});
      throw new TwError('malformed', { status: response.status });
    }
    chunks.push(Buffer.from(value));
  }
  return Buffer.concat(chunks).toString('utf8');
}

async function readJson(response) {
  let text;
  try { text = await readText(response); } catch (error) {
    if (error instanceof TwError) throw error;
    throw new TwError('unavailable', { status: response.status });
  }
  try { return JSON.parse(text); } catch { throw new TwError('malformed', { status: response.status }); }
}

function problemOf(status, body) {
  const code = typeof body?.code === 'string' ? body.code : '';
  const traceId = typeof body?.traceId === 'string' ? body.traceId : '';
  if (status === 429) return new TwError('rate_limited', { status, code, traceId });
  if (status === 401 || status === 403 && /^AUTH_|API_KEY/.test(code)) return new TwError('auth', { status, code, traceId });
  if (status === 400 || status === 403 || status === 404 || status === 409 || status === 422) {
    return new TwError('rejected', { status, code, traceId });
  }
  return new TwError('unavailable', { status, code, traceId });
}

/** Unsigned transaction response: { unsignedXdr, txHash, contractId? } */
export function parseUnsignedResponse(body, { requireContractId = false } = {}) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new TwError('malformed');
  const { unsignedXdr, txHash, contractId } = body;
  if (typeof unsignedXdr !== 'string' || !unsignedXdr || unsignedXdr.length > 60000) throw new TwError('malformed');
  if (typeof txHash !== 'string' || !HASH_PATTERN.test(txHash)) throw new TwError('malformed');
  if (requireContractId && !isContractId(contractId)) throw new TwError('malformed');
  if (!requireContractId && contractId != null && !isContractId(contractId)) throw new TwError('malformed');
  return { unsignedXdr, txHash, contractId: requireContractId ? contractId : null };
}

/** send-transaction response: { txHash, ledger, code? , contractId?, escrow? } */
export function parseSendResponse(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new TwError('malformed');
  const { txHash, ledger, code, contractId } = body;
  if (typeof txHash !== 'string' || !HASH_PATTERN.test(txHash)) throw new TwError('malformed');
  if (!Number.isSafeInteger(ledger) || ledger < 0) throw new TwError('malformed');
  if (code !== undefined && code !== 'STELLAR_TX_SUBMITTED' && code !== 'STELLAR_TX_SUBMITTED_INDEXER_LAGGING') {
    throw new TwError('malformed');
  }
  if (code === undefined && !isContractId(contractId)) throw new TwError('malformed');
  return { txHash, ledger, code: code || null, contractId: isContractId(contractId) ? contractId : null };
}

const addressList = value => Array.isArray(value) && value.length <= 5 && value.every(isValidStellarPublicKey);

/** GET /escrow/single-release/v2/{contractId}: shape check only (business validation lives in escrow-rules). */
export function parseEscrowResponse(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new TwError('malformed');
  const { contractId, engagementId, amount, platformFee, trustline, roles, milestones, dispute, released } = body;
  const ok = isContractId(contractId) && typeof engagementId === 'string' && engagementId.length <= 128 &&
    numberToStroops(amount) !== null && typeof platformFee === 'number' && Number.isFinite(platformFee) &&
    trustline && typeof trustline === 'object' && typeof trustline.symbol === 'string' && typeof trustline.address === 'string' &&
    roles && typeof roles === 'object' &&
    addressList(roles.approvers) && addressList(roles.serviceProviders) && addressList(roles.releaseSigners) &&
    addressList(roles.disputeResolvers) && (roles.observers === undefined || addressList(roles.observers)) &&
    isValidStellarPublicKey(roles.platform) && isValidStellarPublicKey(roles.receiver) && isValidStellarPublicKey(roles.admin) &&
    Array.isArray(milestones) && milestones.length <= 50 &&
    milestones.every(m => m && typeof m.status === 'string' && m.approvals && typeof m.approvals.target === 'number') &&
    dispute && typeof dispute.isDisputed === 'boolean' && typeof dispute.resolved === 'boolean' &&
    typeof released === 'boolean';
  if (!ok) throw new TwError('malformed');
  return {
    contractId, engagementId, amount, platformFee,
    trustline: { symbol: trustline.symbol, address: trustline.address },
    roles: {
      approvers: [...roles.approvers], serviceProviders: [...roles.serviceProviders], platform: roles.platform,
      releaseSigners: [...roles.releaseSigners], disputeResolvers: [...roles.disputeResolvers],
      receiver: roles.receiver, admin: roles.admin, observers: roles.observers ? [...roles.observers] : [],
    },
    milestones: milestones.map(m => ({
      status: m.status, approvals: { target: m.approvals.target, approvalCount: Number(m.approvals.approvalCount) || 0 },
    })),
    dispute: { isDisputed: dispute.isDisputed, resolved: dispute.resolved, reason: typeof dispute.reason === 'string' ? dispute.reason : '' },
    released,
  };
}

/** GET /escrow/single-release/v2/escrow-balances: [{ address, balance, decimals }]. Returns stroops BigInt. */
export function parseBalanceResponse(body, contractId) {
  if (!Array.isArray(body) || body.length > 20) throw new TwError('malformed');
  const entry = body.find(item => item && item.address === contractId);
  if (!entry || entry.decimals !== 7) throw new TwError('malformed');
  const stroops = numberToStroops(entry.balance);
  if (stroops === null) throw new TwError('malformed');
  return stroops;
}

/**
 * Creates the client. options: { apiKey, baseUrl, fetchImpl = fetch, timeoutMs }.
 * baseUrl must already be validated against the allowlist (escrowConfig does it).
 */
export function createTrustlessWorkClient({ apiKey, baseUrl, fetchImpl = globalThis.fetch, timeoutMs = TW_TIMEOUT_MS }) {
  if (!apiKey || !baseUrl) throw new Error('trustless_work_not_configured');
  async function call(method, path, body) {
    let response;
    try {
      response = await fetchImpl(baseUrl + path, {
        method,
        headers: { 'x-api-key': apiKey, Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}) },
        body: body ? JSON.stringify(body) : undefined,
        redirect: 'error',
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch {
      throw new TwError('unavailable');
    }
    const data = await readJson(response);
    if (response.status !== 200 && response.status !== 201) throw problemOf(response.status, data);
    return data;
  }
  return {
    async buildAction(action, payload) {
      const path = ACTION_PATHS[action];
      if (!path) throw new Error('unknown_action');
      return parseUnsignedResponse(await call('POST', path, payload), { requireContractId: action === 'deploy' });
    },
    async sendTransaction(signedXdr) {
      return parseSendResponse(await call('POST', '/stellar/send-transaction', { signedXdr }));
    },
    async getEscrow(contractId) {
      if (!isContractId(contractId)) throw new Error('invalid_contract');
      return parseEscrowResponse(await call('GET', '/escrow/single-release/v2/' + contractId));
    },
    async getBalance(contractId) {
      if (!isContractId(contractId)) throw new Error('invalid_contract');
      const query = '?addresses=' + encodeURIComponent(contractId);
      return parseBalanceResponse(await call('GET', '/escrow/single-release/v2/escrow-balances' + query), contractId);
    },
  };
}
