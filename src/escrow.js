// Client logic for "Cobro con garantia" (escrow with Trustless Work). No DOM here: every dependency that touches
// the network or the wallet is injectable so the flows can be tested with mocks.
// The server decides every state (see api/escrow-*.js); this module only asks for an unsigned transaction,
// has it signed in the user's wallet, hands it back and waits for the server to report the new state.
import { amountFromRow, ESCROW_SUBMIT_TIMEOUT_CODE, SUBMIT_TIMEOUT_MESSAGE } from './data.js';
import {
  EXPLORER_ROOT, USDC_CODE, assertSupportedAsset, isPublicKey,
} from './utils.js';

export const ESCROW_RPC = 'ayn_public_escrow';
export const ESCROW_STATUSES = Object.freeze([
  'draft', 'awaiting_funding', 'funded', 'delivered', 'released', 'disputed', 'resolved', 'cancelled', 'tampered',
]);
// 'expired' is never stored: it is derived from expires_at for drafts (see effectiveEscrowStatus).
export const DISPLAY_STATUSES = Object.freeze([...ESCROW_STATUSES, 'expired']);
// Statuses that can still change on their own (worth refreshing).
export const LIVE_STATUSES = Object.freeze(['awaiting_funding', 'funded', 'delivered', 'disputed']);
export const MAX_DISPUTE_REASON = 500;
export const POLL_TIMEOUT_MS = 75000;
const PROBE_ID = '00000000-0000-4000-8000-000000000000';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CONTRACT = /^C[A-Z2-7]{55}$/;
const HASH = /^[a-f0-9]{64}$/i;

// [tag css class, Spanish i18n label]
export const STATUS_TAGS = Object.freeze({
  draft: ['gray', 'Borrador'],
  awaiting_funding: ['pending', 'Esperando fondos'],
  funded: ['', 'Fondos en garantía'],
  delivered: ['gold', 'Entrega marcada'],
  released: ['confirmed', 'Liberado'],
  disputed: ['expired', 'En disputa'],
  resolved: ['confirmed', 'Resuelto'],
  cancelled: ['gray', 'Cancelado'],
  expired: ['expired', 'Vencido'],
  tampered: ['expired', 'Revisión requerida'],
});

// ---- statuses and timeline ------------------------------------------------

export function effectiveEscrowStatus(escrow, now = Date.now()) {
  const status = String(escrow?.status || '');
  if (status === 'draft') {
    const expiry = Date.parse(escrow.expiresAt);
    if (Number.isFinite(expiry) && expiry <= now) return 'expired';
  }
  return status;
}

const HAPPY_PATH = [
  ['draft', 'Cobro creado'],
  ['awaiting_funding', 'Garantía creada'],
  ['funded', 'Fondos en garantía'],
  ['delivered', 'Entrega marcada'],
  ['released', 'Fondos liberados al comercio'],
];
const DISPUTE_PATH = [
  ['draft', 'Cobro creado'],
  ['awaiting_funding', 'Garantía creada'],
  ['funded', 'Fondos en garantía'],
  ['disputed', 'Disputa abierta'],
  ['resolved', 'Disputa resuelta por el árbitro'],
];
const PATH_ORDER = ['draft', 'awaiting_funding', 'funded', 'delivered', 'released'];

/** [{key,label,state}] with state done | current | todo | alert. `status` must be an effective status. */
export function escrowTimeline(status) {
  if (status === 'cancelled') return [{ key: 'draft', label: 'Cobro creado', state: 'done' }, { key: 'cancelled', label: 'Cancelado por el comercio', state: 'alert' }];
  if (status === 'expired') return [{ key: 'draft', label: 'Cobro creado', state: 'done' }, { key: 'expired', label: 'El enlace venció sin fondos', state: 'alert' }];
  if (status === 'tampered') return [{ key: 'tampered', label: 'Cambios inesperados en la garantía', state: 'alert' }];
  const dispute = status === 'disputed' || status === 'resolved';
  const path = dispute ? DISPUTE_PATH : HAPPY_PATH;
  const index = path.findIndex(([key]) => key === status);
  const terminal = status === 'released' || status === 'resolved';
  return path.map(([key, label], i) => {
    let state = 'todo';
    if (index >= 0 && (i < index || (i === index && terminal))) state = 'done';
    else if (i === index) state = 'current';
    if (dispute && key === 'disputed' && status === 'resolved') state = 'done';
    return { key, label, state };
  });
}

// ---- public data ----------------------------------------------------------

export function normalizePublicEscrow(row) {
  if (!row || !isPublicKey(row.merchant_address)) return null;
  if (String(row.network || '') !== 'testnet' || row.asset_code !== USDC_CODE) return null;
  if (!ESCROW_STATUSES.includes(row.status)) return null;
  try { assertSupportedAsset(row.asset_code, row.asset_issuer); } catch { return null; }
  const amount = amountFromRow({ amount_text: row.amount });
  if (!(Number(amount) > 0)) return null;
  return {
    businessName: String(row.business_name || ''),
    amount,
    assetCode: row.asset_code,
    assetIssuer: String(row.asset_issuer),
    concept: String(row.concept || ''),
    status: row.status,
    expiresAt: row.expires_at || '',
    address: row.merchant_address,
    walletVerified: row.wallet_verified === true,
    contractId: CONTRACT.test(String(row.contract_id || '')) ? row.contract_id : '',
    payerAddress: isPublicKey(row.payer_address) ? row.payer_address : '',
    network: 'testnet',
  };
}

// Resolves to the normalized escrow, or null when it does not exist. Throws on transport/database errors.
export async function loadPublicEscrow(client, id) {
  if (!client) throw new Error('unconfigured');
  const { data, error } = await client.rpc(ESCROW_RPC, { p_id: id });
  if (error) throw new Error(error.message || 'rpc_failed');
  const row = Array.isArray(data) ? data[0] : data;
  return row ? normalizePublicEscrow(row) : null;
}

export function escrowLinkFor(id, loc = globalThis.location) {
  return `${loc.origin}${loc.pathname}#/escrow/${id}`;
}
export const explorerContract = id => `${EXPLORER_ROOT}/contract/${encodeURIComponent(id)}`;

// ---- who can do what ------------------------------------------------------

/**
 * anonymous (no session) | merchant (owns the escrow) | payer (can fund/confirm: no payer fixed yet or the connected
 * wallet is the fixed payer) | unknown (a payer is fixed and no wallet is connected yet) | other (another wallet).
 */
export function viewerRole({ loggedIn, isOwner, viewerAddress = '', escrow }) {
  if (!loggedIn) return 'anonymous';
  if (isOwner) return 'merchant';
  const payer = escrow?.payerAddress || '';
  if (viewerAddress) {
    if (viewerAddress === escrow?.address) return 'other';
    return !payer || viewerAddress === payer ? 'payer' : 'other';
  }
  return payer ? 'unknown' : 'payer';
}

/** Buttons the public page may offer: login | connect | fund | deliver | confirm | dispute. */
export function pageActions(status, role) {
  const open = ['draft', 'awaiting_funding', 'funded', 'delivered'].includes(status);
  if (role === 'anonymous') return open ? ['login'] : [];
  if (role === 'merchant') return status === 'funded' ? ['deliver'] : [];
  if (role === 'unknown') return ['awaiting_funding', 'funded', 'delivered'].includes(status) ? ['connect'] : [];
  if (role !== 'payer') return [];
  if (status === 'draft' || status === 'awaiting_funding') return ['fund'];
  if (status === 'funded' || status === 'delivered') return ['confirm', 'dispute'];
  return [];
}

/** Merchant-panel buttons for one escrow: copy | share | cancel | deliver | open. */
export function panelActions(status) {
  const actions = ['copy', 'share', 'open'];
  if (status === 'draft' || status === 'expired') actions.push('cancel');
  if (status === 'funded') actions.push('deliver');
  return ['cancelled', 'tampered'].includes(status) ? ['open'] : actions;
}

/** Signing steps of the "Fondear" button: a fresh draft needs deploy + fund, a deployed one only fund. */
export function fundSteps(status) {
  return status === 'draft' ? ['deploy', 'fund'] : ['fund'];
}

// ---- payer readiness (USDC line of trust + balance) -----------------------

const UNITS = 10000000n;
function toUnits(text) {
  const m = /^(\d+)(?:\.(\d{1,7}))?$/.exec(String(text ?? '').trim());
  return m ? BigInt(m[1]) * UNITS + BigInt((m[2] || '').padEnd(7, '0')) : 0n;
}

/** snapshot = fetchAccountSnapshot result (or null when the account does not exist). */
export function payerReadiness({ snapshot, amount, issuer }) {
  if (!snapshot) return { state: 'no_account' };
  const usdc = (snapshot.balances || []).find(b => b.code === USDC_CODE && b.issuer === issuer);
  if (!usdc) return { state: 'no_trustline' };
  if (toUnits(usdc.amount) < toUnits(amount)) return { state: 'low_balance', balance: String(usdc.amount) };
  return { state: 'ok', balance: String(usdc.amount) };
}

// ---- errors ---------------------------------------------------------------

export class EscrowFlowError extends Error {
  constructor(kind, message, cause) {
    super(message);
    this.name = 'EscrowFlowError';
    this.kind = kind;
    if (cause !== undefined) this.cause = cause;
  }
}

const SERVER_TEXT_RULES = [
  [/inesperada/i, 'unexpected_tx', 'El servicio de garantía devolvió una transacción inesperada. No la firmes y vuelve a intentarlo más tarde.'],
  [/no coincide con la revisada|otra transaccion/i, 'tampered_tx', 'La transacción firmada no coincide con la revisada, así que no se envió. No se movió ningún dinero.'],
  [/ya fue enviada/i, 'conflict', 'Esta operación ya fue enviada. Actualiza el estado del cobro.'],
];
const KIND_MESSAGES = {
  disabled: 'El cobro con garantía no está disponible en este momento. Inténtalo más tarde.',
  rate_limited: 'Demasiados intentos seguidos. Espera unos minutos y vuelve a intentarlo.',
  session: 'Tu sesión expiró. Vuelve a iniciar sesión para continuar.',
  forbidden: 'Tu cuenta o tu billetera no puede hacer esta acción en este cobro.',
  not_found: 'Este cobro con garantía no existe.',
  intent_expired: 'La operación expiró antes de enviarse. Vuelve a empezar.',
  conflict: 'Esta acción ya no está disponible en el estado actual del cobro. Actualiza la página.',
  tampered_escrow: 'La garantía tiene cambios inesperados y se bloqueó por seguridad. No envíes fondos.',
  rejected: 'Cancelaste la firma en tu billetera. No se movió ningún dinero.',
  wallet_mismatch: 'La cuenta activa de tu billetera no es la que debe firmar esta operación.',
  submit_pending: SUBMIT_TIMEOUT_MESSAGE,
  network: 'No se pudo conectar con el servidor. Revisa tu conexión e inténtalo de nuevo.',
  unavailable: 'El servicio de garantía no respondió. Inténtalo de nuevo en unos minutos.',
  unknown: 'No se pudo completar la operación. Inténtalo de nuevo.',
};
const REJECTED = /rechaz|cancel|reject|declin|denied|closed the modal/i;

/** Maps anything thrown by the API layer, the wallet or the flow itself to { kind, message } (Spanish i18n keys). */
export function classifyEscrowError(error) {
  if (error instanceof EscrowFlowError) return { kind: error.kind, message: error.message };
  const status = Number(error?.status) || 0;
  const code = String(error?.code || '');
  const text = String(error?.message || '');
  const done = kind => ({ kind, message: KIND_MESSAGES[kind] });
  if (code === 'escrow_disabled') return done('disabled');
  if (code === ESCROW_SUBMIT_TIMEOUT_CODE) return done('submit_pending');
  if (code === 'xdr_mismatch') return { kind: 'tampered_tx', message: text || KIND_MESSAGES.unknown };
  if (code === 'signer_mismatch') return done('wallet_mismatch');
  if (code === 'bad_input') return { kind: 'unexpected_tx', message: text };
  if (code === 'signature_rejected' || (!status && REJECTED.test(text))) return done('rejected');
  if (status === 429) return done('rate_limited');
  if (status === 401) return done('session');
  if (status === 403) return done('forbidden');
  if (status === 404) return done('not_found');
  if (status === 410) return done('intent_expired');
  for (const [pattern, kind, message] of SERVER_TEXT_RULES) {
    if (status && pattern.test(text.normalize('NFD').replace(/\p{Diacritic}/gu, ''))) return { kind, message };
  }
  if (status === 409 || status === 400) return done('conflict');
  if (status === 503) return done('unavailable');
  if (status >= 500) return done('unavailable');
  if (!status && /conectar con el servidor/i.test(text)) return done('network');
  return { kind: 'unknown', message: text || KIND_MESSAGES.unknown };
}

const asFlowError = error => {
  if (error instanceof EscrowFlowError) return error;
  const { kind, message } = classifyEscrowError(error);
  return new EscrowFlowError(kind, message, error);
};

// ---- the signing flow -----------------------------------------------------

// Statuses that prove the action took effect (the chain may skip intermediate states, so later ones count too).
const SETTLED_AFTER = Object.freeze({
  deploy: ['awaiting_funding', 'funded', 'delivered', 'released', 'disputed', 'resolved'],
  fund: ['funded', 'delivered', 'released', 'disputed', 'resolved'],
  deliver: ['delivered', 'released', 'disputed', 'resolved'],
  approve_release: ['released'],
  dispute: ['disputed', 'resolved'],
});
export const settledStatuses = action => SETTLED_AFTER[action] || [];

const defaultSleep = ms => new Promise(resolve => setTimeout(resolve, ms));

/** Polls the server (which reads the chain) with growing delays until the escrow reaches one of `expected`. */
export async function waitForEscrowStatus({
  api, getToken, escrowId, expected, status = '', sleep = defaultSleep, now = () => Date.now(),
  timeoutMs = POLL_TIMEOUT_MS, delays = [1500, 2500, 4000, 6000, 8000], onTick,
}) {
  const wanted = new Set(expected);
  const deadline = now() + timeoutMs;
  let current = status;
  let attempt = 0;
  for (;;) {
    if (current === 'tampered') throw new EscrowFlowError('tampered_escrow', KIND_MESSAGES.tampered_escrow);
    if (wanted.has(current)) return { status: current, settled: true };
    if (now() >= deadline) return { status: current, settled: false };
    await sleep(delays[Math.min(attempt, delays.length - 1)]);
    attempt += 1;
    try {
      const result = await api.syncEscrow(await getToken(), escrowId);
      if (typeof result?.status === 'string') current = result.status;
    } catch (error) {
      // A hiccup while polling is not a failure: the transaction is already on the network.
      const { kind } = classifyEscrowError(error);
      if (['disabled', 'session', 'not_found', 'forbidden'].includes(kind)) throw asFlowError(error);
      if (kind === 'rate_limited') await sleep(5000);
    }
    onTick?.(current, attempt);
  }
}

/**
 * Whole flow for one on-chain action.
 *  1. the server builds the unsigned transaction (api.requestEscrowAction),
 *  2. signXdr signs it in the wallet after checking it is the announced transaction (hash == txHash),
 *  3. the signed transaction goes back to the server (api.submitEscrowIntent),
 *  4. we poll the server until the new state shows up.
 * Resolves { txHash, status, settled }. Throws EscrowFlowError. A signature that fails any check never reaches step 3.
 */
export async function runEscrowAction({
  api, getToken, signXdr, escrowId, action, signer, reason, evidence, status = '',
  onStage = () => {}, sleep, now, timeoutMs, delays,
}) {
  try {
    onStage('requesting');
    const intent = await api.requestEscrowAction(await getToken(), { escrowId, action, signer, reason, evidence });
    if (!UUID.test(String(intent?.intentId || '')) || !HASH.test(String(intent?.txHash || '')) || typeof intent?.unsignedXdr !== 'string' || !intent.unsignedXdr) {
      throw new EscrowFlowError('unexpected_tx', 'El servicio de garantía devolvió una transacción inesperada. No la firmes y vuelve a intentarlo más tarde.');
    }
    const txHash = intent.txHash.toLowerCase();
    onStage('signing');
    const signedXdr = await signXdr({ xdr: intent.unsignedXdr, expectedHash: txHash, signer });
    if (typeof signedXdr !== 'string' || !signedXdr) throw new EscrowFlowError('rejected', KIND_MESSAGES.rejected);
    onStage('submitting');
    let sent = null;
    try {
      sent = await api.submitEscrowIntent(await getToken(), { intentId: intent.intentId, signedXdr });
    } catch (error) {
      // The client gave up waiting, not the server: the transaction may already be on the network, so keep checking.
      if (error?.code !== ESCROW_SUBMIT_TIMEOUT_CODE) throw error;
    }
    if (sent?.txHash && String(sent.txHash).toLowerCase() !== txHash) {
      throw new EscrowFlowError('tampered_tx', 'El servidor reportó otra transacción distinta de la firmada. Revisa el estado del cobro antes de continuar.');
    }
    onStage('confirming');
    const outcome = await waitForEscrowStatus({
      api, getToken, escrowId, expected: settledStatuses(action),
      status: typeof sent?.escrowStatus === 'string' ? sent.escrowStatus : status, sleep, now, timeoutMs, delays,
    });
    return { txHash, ...outcome };
  } catch (error) {
    throw asFlowError(error);
  }
}

/** Runs the actions of `fundSteps(status)` in order, reporting which step (1-based) is in progress. */
export async function runFundFlow({ status, onStep = () => {}, run }) {
  const steps = fundSteps(status);
  let outcome = { status, settled: false };
  for (let i = 0; i < steps.length; i += 1) {
    onStep({ index: i + 1, total: steps.length, action: steps[i] });
    outcome = await run(steps[i], outcome.status || status);
    if (!outcome.settled) {
      throw new EscrowFlowError('conflict', 'Todavía estamos esperando la confirmación de la red. Actualiza el estado en unos segundos antes de continuar.');
    }
  }
  return outcome;
}

/** 'enabled' | 'disabled' | 'unknown'. One cheap authenticated call about an id that cannot exist. */
export async function probeEscrowAvailability({ api, getToken }) {
  try {
    await api.syncEscrow(await getToken(), PROBE_ID);
    return 'enabled';
  } catch (error) {
    if (error?.code === 'escrow_disabled') return 'disabled';
    return Number(error?.status) === 404 ? 'enabled' : 'unknown';
  }
}

// ---- return to the same page after signing in ------------------------------

const RETURN_KEY = 'aynqora_return_hash';
const RETURN_TTL_MS = 30 * 60 * 1000;
const RETURN_HASH = /^#\/escrow\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export function rememberReturnHash(hash, storage = globalThis.sessionStorage, now = Date.now()) {
  const clean = String(hash || '').toLowerCase().split('?')[0].replace(/\/+$/, '');
  if (!RETURN_HASH.test(clean)) return false;
  try { storage?.setItem(RETURN_KEY, JSON.stringify({ hash: clean, at: now })); return true; } catch { return false; }
}

/** Returns the remembered '#/escrow/<uuid>' (once) or ''. Only that route shape is ever accepted. */
export function takeReturnHash(storage = globalThis.sessionStorage, now = Date.now()) {
  try {
    const raw = storage?.getItem(RETURN_KEY);
    storage?.removeItem(RETURN_KEY);
    const saved = JSON.parse(raw || 'null');
    if (!saved || !RETURN_HASH.test(String(saved.hash)) || !(now - Number(saved.at) < RETURN_TTL_MS)) return '';
    return saved.hash;
  } catch { return ''; }
}
