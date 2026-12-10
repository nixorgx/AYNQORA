import { HORIZON_ROOT, isPublicKey, isTransactionHash, amountToUnits } from './utils.js';

export const DEFAULT_BACKOFF = Object.freeze({ base: 1000, max: 30000 });
export const DEFAULT_RETRY_DELAYS = Object.freeze([2000, 5000]);
const MAX_TIMER_MS = 2147483647;
const EXPIRY_GRACE_MS = 50;
const FETCH_TIMEOUT_MS = 10000;
const MAX_REMEMBERED_EVENTS = 200;

/** A request is worth watching only while it is pending and not yet expired. */
export function isRequestWatchable(request, nowMs = Date.now()) {
  if (!request || request.status !== 'pending' || !isPublicKey(request.address)) return false;
  const expiry = Date.parse(request.expiresAt);
  return Number.isFinite(expiry) && expiry > nowMs;
}

/** Same destination, amount and asset. The memo is checked separately against the transaction. */
export function paymentMatchesRequest(payment, request) {
  if (payment?.type !== 'payment' || payment.to !== request.address) return false;
  const units = amountToUnits(payment.amount);
  if (units === null || units !== amountToUnits(request.amount)) return false;
  if (request.assetCode === 'XLM' && !request.assetIssuer) return payment.asset_type === 'native';
  return payment.asset_type !== 'native'
    && payment.asset_code === request.assetCode
    && payment.asset_issuer === request.assetIssuer;
}

function parseEvent(event) {
  try {
    const data = typeof event?.data === 'string' ? JSON.parse(event.data) : event?.data;
    return data && typeof data === 'object' ? data : null;
  } catch {
    return null;
  }
}

/**
 * Watches Horizon payment streams for pending requests and hands matches to `verify`.
 * Confirmation itself is never decided here: `verify(requestId, hash)` must run the
 * existing verification flow (server side in authenticated mode).
 *
 * `verify` resolves `false` (or throws) when it could not complete yet; it is retried.
 */
export function createPaymentWatcher({
  EventSource: EventSourceImpl = globalThis.EventSource,
  fetch: fetcher = globalThis.fetch,
  horizonRoot = HORIZON_ROOT,
  verify,
  onConfirmed = () => {},
  onError = () => {},
  onExpire = () => {},
  now = () => Date.now(),
  schedule = (fn, ms) => setTimeout(fn, ms),
  cancel = (handle) => clearTimeout(handle),
  backoff = DEFAULT_BACKOFF,
  retryDelays = DEFAULT_RETRY_DELAYS,
} = {}) {
  const supported = typeof EventSourceImpl === 'function' && typeof fetcher === 'function' && typeof verify === 'function';
  const streams = new Map();
  const inFlight = new Set();
  const seenEvents = new Set();
  let latestRequests = [];
  let watched = new Map();
  let expiryTimer = null;
  let generation = 0;

  const delay = (ms) => new Promise((resolve) => { schedule(resolve, ms); });

  function rememberEvent(key) {
    seenEvents.add(key);
    if (seenEvents.size > MAX_REMEMBERED_EVENTS) seenEvents.delete(seenEvents.values().next().value);
  }

  async function withRetries(runGeneration, task) {
    let lastError;
    for (let attempt = 0; attempt <= retryDelays.length; attempt += 1) {
      if (runGeneration !== generation) return { aborted: true };
      try {
        const value = await task();
        return runGeneration === generation ? { value } : { aborted: true };
      } catch (error) {
        lastError = error;
        if (attempt < retryDelays.length) await delay(retryDelays[attempt]);
      }
    }
    return runGeneration === generation ? { error: lastError } : { aborted: true };
  }

  async function fetchTransaction(hash) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
    try {
      const response = await fetcher(`${horizonRoot}/transactions/${encodeURIComponent(hash)}`, {
        headers: { Accept: 'application/json' },
        signal: controller.signal,
      });
      if (!response.ok) throw new Error(`Horizon ${response.status}`);
      return await response.json();
    } finally {
      clearTimeout(timer);
    }
  }

  const liveCandidates = (address, payment) => (watched.get(address) || []).filter((request) =>
    isRequestWatchable(request, now()) && !inFlight.has(request.id) && paymentMatchesRequest(payment, request));

  async function handlePayment(address, payment) {
    const hash = String(payment.transaction_hash || '').toLowerCase();
    if (!isTransactionHash(hash) || payment.to !== address) return;
    if (!liveCandidates(address, payment).length) return;
    const eventKey = `${address}:${payment.id ?? ''}:${hash}`;
    if (seenEvents.has(eventKey)) return;
    rememberEvent(eventKey);
    const runGeneration = generation;

    const lookup = await withRetries(runGeneration, async () => {
      const tx = await fetchTransaction(hash);
      if (String(tx?.hash || '').toLowerCase() !== hash) throw new Error('Horizon devolvió otra transacción.');
      return tx;
    });
    if (lookup.aborted) return;
    if (lookup.error) { seenEvents.delete(eventKey); onError(lookup.error); return; }
    const tx = lookup.value;
    if (tx.successful !== true || tx.memo_type !== 'text') return;

    // No awaits between choosing the request and marking it in flight: duplicates cannot interleave.
    const request = liveCandidates(address, payment).find((item) => item.memo === tx.memo);
    if (!request) return;
    inFlight.add(request.id);
    try {
      const outcome = await withRetries(runGeneration, async () => {
        if ((await verify(request.id, hash)) === false) throw new Error('Verification not completed.');
        return true;
      });
      if (outcome.aborted) return;
      if (outcome.error) { seenEvents.delete(eventKey); onError(outcome.error, { request, hash }); return; }
      onConfirmed({ request, hash, payment });
    } finally {
      inFlight.delete(request.id);
    }
  }

  function handleMessage(stream, event) {
    const data = parseEvent(event);
    if (!data) return;
    if (typeof data.paging_token === 'string') stream.lastToken = data.paging_token;
    if (data.type !== 'payment') return;
    handlePayment(stream.address, data).catch((error) => onError(error));
  }

  function scheduleReconnect(stream) {
    const wait = Math.min(backoff.max, backoff.base * 2 ** stream.attempt);
    stream.attempt += 1;
    stream.timer = schedule(() => {
      stream.timer = null;
      if (streams.get(stream.address) === stream) connect(stream);
    }, wait);
  }

  function connect(stream) {
    const cursor = stream.lastToken || 'now';
    const url = `${horizonRoot}/accounts/${encodeURIComponent(stream.address)}/payments?cursor=${encodeURIComponent(cursor)}`;
    let source;
    try {
      source = new EventSourceImpl(url);
    } catch (error) {
      onError(error);
      scheduleReconnect(stream);
      return;
    }
    stream.source = source;
    source.onopen = () => { if (stream.source === source) stream.attempt = 0; };
    source.onmessage = (event) => { if (stream.source === source) handleMessage(stream, event); };
    source.onerror = () => {
      if (stream.source !== source) return;
      source.close();
      stream.source = null;
      scheduleReconnect(stream);
    };
  }

  function closeStream(address) {
    const stream = streams.get(address);
    if (!stream) return;
    streams.delete(address);
    if (stream.timer !== null) cancel(stream.timer);
    stream.timer = null;
    const { source } = stream;
    stream.source = null;
    source?.close();
  }

  function scheduleExpiry() {
    if (expiryTimer !== null) { cancel(expiryTimer); expiryTimer = null; }
    let earliest = Infinity;
    for (const list of watched.values()) {
      for (const request of list) earliest = Math.min(earliest, Date.parse(request.expiresAt));
    }
    if (!Number.isFinite(earliest)) return;
    const wait = Math.min(Math.max(earliest - now(), 0) + EXPIRY_GRACE_MS, MAX_TIMER_MS);
    expiryTimer = schedule(() => {
      expiryTimer = null;
      const before = [...watched.values()].reduce((sum, list) => sum + list.length, 0);
      reconcile();
      const after = [...watched.values()].reduce((sum, list) => sum + list.length, 0);
      if (after < before) onExpire();
    }, wait);
  }

  function reconcile() {
    const current = now();
    const next = new Map();
    for (const request of latestRequests) {
      if (!isRequestWatchable(request, current)) continue;
      next.set(request.address, [...(next.get(request.address) || []), request]);
    }
    watched = next;
    for (const address of [...streams.keys()]) if (!next.has(address)) closeStream(address);
    for (const address of next.keys()) {
      if (streams.has(address)) continue;
      const stream = { address, source: null, lastToken: '', attempt: 0, timer: null };
      streams.set(address, stream);
      connect(stream);
    }
    scheduleExpiry();
  }

  return {
    supported,
    /** Reconcile open streams with the given requests (idempotent, safe to call on every render). */
    sync(requests) {
      if (!supported) return;
      latestRequests = Array.isArray(requests) ? [...requests] : [];
      reconcile();
    },
    /** Close every stream and abort pending work (leaving the view, signing out, switching wallet). */
    stop() {
      generation += 1;
      latestRequests = [];
      watched = new Map();
      for (const address of [...streams.keys()]) closeStream(address);
      if (expiryTimer !== null) { cancel(expiryTimer); expiryTimer = null; }
      inFlight.clear();
      seenEvents.clear();
    },
    activeAddresses: () => [...streams.keys()],
  };
}
