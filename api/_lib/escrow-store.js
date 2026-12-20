// Supabase REST access for the escrow endpoints, with the service role (server only).
// fetchImpl is injectable for tests. Every call uses a timeout and redirect: 'error'.
import { serviceHeaders, userHeaders } from './server.js';
import { decimalToStroops } from './escrow-rules.js';

const TIMEOUT_MS = 8000;
export const ESCROW_COLUMNS = 'id,user_id,merchant_address,amount_text:amount::text,asset_code,asset_issuer,concept,' +
  'platform_fee_pct,status,network,payer_address,payer_user_id,contract_id,expires_at,last_synced_at,' +
  'expected_payer_address,platform_address,admin_address,resolver_address';
// Intent limits checked BEFORE calling Trustless Work (the DB trigger enforces the same atomically).
export const INTENT_LIMITS = Object.freeze({ windowMs: 5 * 60 * 1000, perUser: 10, perUserEscrow: 5, perEscrow: 20 });
export const INTENT_COLUMNS = 'id,escrow_id,user_id,action,signer,tx_hash,tx_body_len,predicted_contract_id,expires_at,submitted_at';
export const RATE_LIMIT_MARKER = 'ayn_escrow_rate_limited';
export const HORIZON_TESTNET = 'https://horizon-testnet.stellar.org';

export class StoreError extends Error {
  constructor(kind, status = 0) { super('store_' + kind); this.kind = kind; this.status = status; }
}

export function createEscrowStore(config, fetchImpl = globalThis.fetch) {
  async function request(url, options = {}) {
    try {
      return await fetchImpl(url, { ...options, redirect: 'error', signal: AbortSignal.timeout(TIMEOUT_MS) });
    } catch {
      throw new StoreError('unavailable');
    }
  }
  async function json(response) {
    try { return await response.json(); } catch { throw new StoreError('malformed', response.status); }
  }
  const rest = table => new URL(config.url + '/rest/v1/' + table);
  const service = extra => serviceHeaders(config, extra);

  return {
    /** Validates the caller's Supabase JWT. Returns { id } or null. */
    async authenticate(authorization) {
      const response = await request(config.url + '/auth/v1/user', { headers: userHeaders(config, authorization) });
      if (!response.ok) return null;
      const user = await json(response);
      const id = String(user?.id || '');
      return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id) ? { id: id.toLowerCase() } : null;
    },
    async getEscrow(id) {
      const url = rest('ayn_escrow_requests');
      url.searchParams.set('select', ESCROW_COLUMNS);
      url.searchParams.set('id', 'eq.' + id);
      url.searchParams.set('limit', '1');
      const response = await request(url.toString(), { headers: service() });
      if (!response.ok) throw new StoreError('read_failed', response.status);
      const rows = await json(response);
      if (!Array.isArray(rows)) throw new StoreError('malformed');
      return rows[0] || null;
    },
    async isMerchantWalletVerified(row) {
      // Mirror ayn_escrow_insert. Never borrow another user's proof or change either wallet.
      if (!row.user_id || !row.merchant_address || row.network !== 'testnet') return false;
      for (const [table, column] of [['ayn_wallets', 'public_key'], ['ayn_businesses', 'wallet_address']]) {
        const url = rest(table);
        url.searchParams.set('select', 'verified_at');
        url.searchParams.set('user_id', 'eq.' + row.user_id);
        url.searchParams.set(column, 'eq.' + row.merchant_address);
        if (table === 'ayn_wallets') url.searchParams.set('network', 'eq.testnet');
        url.searchParams.set('verified_at', 'not.is.null');
        url.searchParams.set('limit', '1');
        const response = await request(url.toString(), { headers: service() });
        if (!response.ok) throw new StoreError('read_failed', response.status);
        const rows = await json(response);
        if (!Array.isArray(rows) || rows.length > 1) throw new StoreError('malformed');
        if (rows.length) return Boolean(rows[0]?.verified_at);
      }
      return false;
    },
    /** Inserts an intent. Returns { ok: true } or { ok: false, rateLimited }. The DB trigger enforces limits. */
    async insertIntent(intent) {
      const response = await request(rest('ayn_escrow_intents').toString(), {
        method: 'POST',
        headers: service({ 'Content-Type': 'application/json', Prefer: 'return=minimal' }),
        body: JSON.stringify(intent),
      });
      if (response.ok) return { ok: true };
      let rateLimited = false;
      try { rateLimited = String((await response.json())?.message || '').includes(RATE_LIMIT_MARKER); } catch { /* not JSON */ }
      return { ok: false, rateLimited, status: response.status };
    },
    async getIntent(id, userId) {
      const url = rest('ayn_escrow_intents');
      url.searchParams.set('select', INTENT_COLUMNS);
      url.searchParams.set('id', 'eq.' + id);
      url.searchParams.set('user_id', 'eq.' + userId);
      url.searchParams.set('limit', '1');
      const response = await request(url.toString(), { headers: service() });
      if (!response.ok) throw new StoreError('read_failed', response.status);
      const rows = await json(response);
      if (!Array.isArray(rows)) throw new StoreError('malformed');
      return rows[0] || null;
    },
    /** Atomic single-use consumption: true only for the one request that flips submitted_at from null. */
    async consumeIntent(id, userId, nowIso) {
      const url = rest('ayn_escrow_intents');
      url.searchParams.set('id', 'eq.' + id);
      url.searchParams.set('user_id', 'eq.' + userId);
      url.searchParams.set('submitted_at', 'is.null');
      url.searchParams.set('expires_at', 'gt.' + nowIso);
      const response = await request(url.toString(), {
        method: 'PATCH',
        headers: service({ 'Content-Type': 'application/json', Prefer: 'return=representation' }),
        body: JSON.stringify({ submitted_at: nowIso }),
      });
      if (!response.ok) throw new StoreError('write_failed', response.status);
      const rows = await json(response);
      return Array.isArray(rows) && rows.length === 1;
    },
    /** True when the caller is within the intent limits (counted in the DB before any TW call). */
    async withinIntentLimits(userId, escrowId, now) {
      const since = new Date(now - INTENT_LIMITS.windowMs).toISOString();
      const byUser = rest('ayn_escrow_intents');
      byUser.searchParams.set('select', 'escrow_id');
      byUser.searchParams.set('user_id', 'eq.' + userId);
      byUser.searchParams.set('created_at', 'gt.' + since);
      byUser.searchParams.set('limit', String(INTENT_LIMITS.perUser + 1));
      const byEscrow = rest('ayn_escrow_intents');
      byEscrow.searchParams.set('select', 'id');
      byEscrow.searchParams.set('escrow_id', 'eq.' + escrowId);
      byEscrow.searchParams.set('created_at', 'gt.' + since);
      byEscrow.searchParams.set('limit', String(INTENT_LIMITS.perEscrow + 1));
      const [userResponse, escrowResponse] = await Promise.all([
        request(byUser.toString(), { headers: service() }), request(byEscrow.toString(), { headers: service() }),
      ]);
      if (!userResponse.ok || !escrowResponse.ok) throw new StoreError('read_failed');
      const userRows = await json(userResponse);
      const escrowRows = await json(escrowResponse);
      if (!Array.isArray(userRows) || !Array.isArray(escrowRows)) throw new StoreError('malformed');
      return userRows.length < INTENT_LIMITS.perUser && escrowRows.length < INTENT_LIMITS.perEscrow &&
        userRows.filter(r => r.escrow_id === escrowId).length < INTENT_LIMITS.perUserEscrow;
    },
    /** Atomic per-user rate limit for other calls (RPC ayn_escrow_take_rate, service_role only). */
    async takeRateToken(userId, kind, limit, windowSeconds) {
      const response = await request(config.url + '/rest/v1/rpc/ayn_escrow_take_rate', {
        method: 'POST',
        headers: service({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ p_user_id: userId, p_kind: kind, p_limit: limit, p_window_seconds: windowSeconds }),
      });
      if (!response.ok) throw new StoreError('write_failed', response.status);
      return (await json(response)) === true;
    },
    /** True when `userId` has requested a deploy for this escrow (lets a would-be payer poll a draft). */
    async hasDeployIntent(escrowId, userId) {
      const url = rest('ayn_escrow_intents');
      url.searchParams.set('select', 'id');
      url.searchParams.set('escrow_id', 'eq.' + escrowId);
      url.searchParams.set('user_id', 'eq.' + userId);
      url.searchParams.set('action', 'eq.deploy');
      url.searchParams.set('limit', '1');
      const response = await request(url.toString(), { headers: service() });
      if (!response.ok) throw new StoreError('read_failed', response.status);
      const rows = await json(response);
      return Array.isArray(rows) && rows.length === 1;
    },
    /** Submitted intents of one action for an escrow, newest first (used by sync). Bounded by the intent limits. */
    async listSubmittedIntents(escrowId, action, limit = 50) {
      const url = rest('ayn_escrow_intents');
      url.searchParams.set('select', INTENT_COLUMNS);
      url.searchParams.set('escrow_id', 'eq.' + escrowId);
      url.searchParams.set('action', 'eq.' + action);
      url.searchParams.set('submitted_at', 'not.is.null');
      url.searchParams.set('order', 'submitted_at.desc');
      url.searchParams.set('limit', String(limit));
      const response = await request(url.toString(), { headers: service() });
      if (!response.ok) throw new StoreError('read_failed', response.status);
      const rows = await json(response);
      if (!Array.isArray(rows)) throw new StoreError('malformed');
      return rows;
    },
    async hasConfirmedFund(escrowId) {
      const url = rest('ayn_escrow_events');
      url.searchParams.set('select', 'id');
      url.searchParams.set('escrow_id', 'eq.' + escrowId);
      url.searchParams.set('action', 'eq.fund');
      url.searchParams.set('confirmed', 'is.true');
      url.searchParams.set('limit', '1');
      const response = await request(url.toString(), { headers: service() });
      if (!response.ok) throw new StoreError('read_failed', response.status);
      const rows = await json(response);
      return Array.isArray(rows) && rows.length > 0;
    },
    /**
     * Records an event keyed by tx_hash. Unconfirmed events never overwrite an existing row (ignore-duplicates);
     * a Horizon confirmation (confirmed: true) upgrades it (merge-duplicates). Never downgrades.
     */
    async recordEvent(event) {
      const url = rest('ayn_escrow_events');
      url.searchParams.set('on_conflict', 'tx_hash');
      const resolution = event.confirmed === true ? 'merge-duplicates' : 'ignore-duplicates';
      const response = await request(url.toString(), {
        method: 'POST',
        headers: service({ 'Content-Type': 'application/json', Prefer: 'return=minimal,resolution=' + resolution }),
        body: JSON.stringify(event),
      });
      if (!response.ok && response.status !== 409) throw new StoreError('write_failed', response.status);
    },
    /** Claims the per-escrow sync slot (throttle). False when another sync ran less than `windowMs` ago. */
    async claimSync(id, now, windowMs) {
      const url = rest('ayn_escrow_requests');
      url.searchParams.set('id', 'eq.' + id);
      url.searchParams.set('or', `(last_synced_at.is.null,last_synced_at.lt.${new Date(now - windowMs).toISOString()})`);
      url.searchParams.set('select', 'id');
      const response = await request(url.toString(), {
        method: 'PATCH',
        headers: service({ 'Content-Type': 'application/json', Prefer: 'return=representation' }),
        body: JSON.stringify({ last_synced_at: new Date(now).toISOString() }),
      });
      if (!response.ok) throw new StoreError('write_failed', response.status);
      const rows = await json(response);
      return Array.isArray(rows) && rows.length === 1;
    },
    /** Atomic transition via RPC ayn_escrow_apply_sync (service_role only). Returns true when applied. */
    async applySync(args) {
      const response = await request(config.url + '/rest/v1/rpc/ayn_escrow_apply_sync', {
        method: 'POST',
        headers: service({ 'Content-Type': 'application/json' }),
        body: JSON.stringify(args),
      });
      if (!response.ok) throw new StoreError('write_failed', response.status);
      return (await json(response)) === true;
    },
    /**
     * Horizon Testnet: true only when `hash` is a successful transaction from the payer with exactly one
     * invoke_host_function operation whose asset_balance_changes contain a USDC transfer from the payer to the
     * escrow contract for exactly the stored amount (and no other outgoing transfer from the payer).
     */
    async isFundTxValid(hash, { payer, contractId, issuer, amountStroops }) {
      const base = HORIZON_TESTNET + '/transactions/' + encodeURIComponent(hash);
      const response = await request(base, { headers: { Accept: 'application/json' } });
      if (response.status === 404) return false;
      if (!response.ok) throw new StoreError('horizon_failed', response.status);
      const tx = await json(response);
      if (tx?.successful !== true || tx?.hash !== hash || tx?.source_account !== payer || tx?.operation_count !== 1) return false;
      const opsResponse = await request(base + '/operations?limit=2', { headers: { Accept: 'application/json' } });
      if (!opsResponse.ok) throw new StoreError('horizon_failed', opsResponse.status);
      const records = (await json(opsResponse))?._embedded?.records;
      if (!Array.isArray(records) || records.length !== 1) return false;
      const op = records[0];
      if (op?.type !== 'invoke_host_function' || op?.transaction_successful !== true) return false;
      if (op.source_account !== undefined && op.source_account !== payer) return false;
      const changes = Array.isArray(op.asset_balance_changes) ? op.asset_balance_changes : [];
      const fromPayer = changes.filter(c => c?.from === payer);
      return fromPayer.length === 1 && fromPayer[0].type === 'transfer' && fromPayer[0].to === contractId &&
        fromPayer[0].asset_code === 'USDC' && fromPayer[0].asset_issuer === issuer &&
        decimalToStroops(fromPayer[0].amount) === amountStroops;
    },
  };
}
