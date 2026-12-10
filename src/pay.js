import { validatePublicConfig } from './auth.js';
import { amountFromRow } from './data.js';
import { paymentMatchesRequest } from './payment-watcher.js';
import {
  HORIZON_ROOT, isPublicKey, makePaymentUri, escapeHtml as e, formatAmount, formatDate,
  shorten, explorerAccount, explorerTx, isTransactionHash,
} from './utils.js';

export const PAY_POLL_MS = 5000;
const RPC_NAME = 'ayn_public_request';

// ---- data -----------------------------------------------------------------

// Separate anon client: never attaches the visitor's own session, so the page behaves the same for everyone.
export function createPublicClient(config = {}, sdk = globalThis.supabase) {
  if (!validatePublicConfig(config)) return null;
  if (typeof sdk?.createClient !== 'function') return null;
  return sdk.createClient(config.supabaseUrl.replace(/\/$/, ''), config.supabasePublishableKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
}

export function normalizePublicRequest(row) {
  if (!row || !isPublicKey(row.wallet_address)) return null;
  const amount = amountFromRow({ amount_text: row.amount });
  const request = {
    businessName: String(row.business_name || ''),
    amount,
    assetCode: String(row.asset_code || ''),
    assetIssuer: String(row.asset_issuer || ''),
    memo: String(row.memo || ''),
    concept: String(row.concept || ''),
    status: String(row.status || ''),
    expiresAt: row.expires_at || '',
    address: row.wallet_address,
    network: String(row.network || ''),
    walletVerified: row.wallet_verified === true,
  };
  if (request.network !== 'testnet') return null;
  try { payUri(request); } catch { return null; }
  return request;
}

// Resolves to the normalized request, or null when it does not exist. Throws on transport/database errors.
export async function loadPublicRequest(client, id) {
  if (!client) throw new Error('unconfigured');
  const { data, error } = await client.rpc(RPC_NAME, { p_id: id });
  if (error) throw new Error(error.message || 'rpc_failed');
  const row = Array.isArray(data) ? data[0] : data;
  return row ? normalizePublicRequest(row) : null;
}

export function payUri(request) {
  return makePaymentUri({
    address: request.address, amount: request.amount, memo: request.memo,
    assetCode: request.assetCode, assetIssuer: request.assetIssuer,
  });
}

export function payLinkFor(id, loc = globalThis.location) {
  return `${loc.origin}${loc.pathname}#/pay/${id}`;
}

// 'paid' and 'cancelled' come from the server; 'expired' is derived from expires_at.
export function effectiveStatus(request, now = Date.now()) {
  if (request.status === 'paid') return 'paid';
  if (request.status === 'cancelled') return 'cancelled';
  const expiry = Date.parse(request.expiresAt);
  if (Number.isFinite(expiry) && expiry <= now) return 'expired';
  return 'pending';
}

// ---- live detection (light Horizon polling, independent from the server status) ----

const MAX_MEMO_CANDIDATES = 5;

// The memo of a transaction is public, so it proves nothing by itself: anyone can send 1 stroop with it.
// A transaction counts only if one of its operations pays this request's destination, amount and asset.
// `request`: { address, memo, amount, assetCode, assetIssuer }.
export async function findPaymentByRequest(request, fetcher = fetch, timeoutMs = 8000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  const getJson = async path => {
    const res = await fetcher(`${HORIZON_ROOT}${path}`, { headers: { Accept: 'application/json' }, signal: ctrl.signal });
    if (res.status === 404) return null; // destination account not active yet: nothing to find
    if (!res.ok) throw new Error(`horizon_${res.status}`);
    return res.json();
  };
  try {
    const body = await getJson(`/accounts/${encodeURIComponent(request.address)}/transactions?order=desc&limit=15`);
    if (!body) return null;
    const candidates = (body._embedded?.records || []).filter(t =>
      t.successful === true && t.memo_type === 'text' && t.memo === request.memo && isTransactionHash(t.hash));
    for (const tx of candidates.slice(0, MAX_MEMO_CANDIDATES)) {
      const hash = tx.hash.toLowerCase();
      const ops = await getJson(`/transactions/${hash}/operations?limit=200`);
      if ((ops?._embedded?.records || []).some(op => paymentMatchesRequest(op, request))) return { hash };
    }
    return null;
  } finally {
    clearTimeout(timer);
  }
}

// Calls onDetected once and stops; stops silently-but-notifies via onExpired when the request expires.
export function createPayWatcher({
  address, memo, amount, assetCode, assetIssuer = '', expiresAt, onDetected, onExpired, onError,
  fetcher = fetch, intervalMs = PAY_POLL_MS, now = () => Date.now(),
  setTimer = setInterval, clearTimer = clearInterval,
}) {
  let timer = null;
  let stopped = false;
  let inflight = false;
  const expiry = Date.parse(expiresAt);
  function stop() {
    stopped = true;
    if (timer !== null) { clearTimer(timer); timer = null; }
  }
  async function tick() {
    if (stopped || inflight) return;
    if (Number.isFinite(expiry) && now() >= expiry) { stop(); onExpired?.(); return; }
    inflight = true;
    try {
      const found = await findPaymentByRequest({ address, memo, amount, assetCode, assetIssuer }, fetcher);
      if (stopped) return;
      if (found) { stop(); onDetected?.(found); }
      else onError?.(null);
    } catch (err) {
      if (!stopped) onError?.(err);
    } finally {
      inflight = false;
    }
  }
  timer = setTimer(() => { void tick(); }, intervalMs);
  void tick();
  return { stop, tick, get active() { return !stopped; } };
}

// ---- view -----------------------------------------------------------------

function noticeBlock(kind, iconHtml, text) {
  return `<div class="notice${kind ? ' ' + kind : ''}" role="${kind === 'error' ? 'alert' : 'status'}">${iconHtml}<span>${text}</span></div>`;
}

function shell(inner) {
  return `<section class="pay-page" aria-labelledby="pay-heading">${inner}</section>`;
}

function messageCard(title, text, kind = '') {
  return shell(`<div class="card pay-card"><span class="kicker">Solicitud de pago</span><h1 id="pay-heading">${title}</h1>${noticeBlock(kind, '', text)}<div class="form-buttons"><a class="btn btn-outline" href="#/">Ir al inicio</a></div></div>`);
}

const STATUS_TAG = {
  pending: ['pending', 'Pendiente de pago'],
  paid: ['confirmed', 'Pagado'],
  expired: ['gray', 'Vencida'],
  cancelled: ['gray', 'Cancelada'],
};
const STATUS_MESSAGE = {
  paid: ['Esta solicitud ya fue pagada.', ''],
  expired: ['Esta solicitud venció. Pide un enlace nuevo al comercio.', 'warning'],
  cancelled: ['El comercio canceló esta solicitud. No realices el pago.', 'warning'],
};

/**
 * @param {{phase:string, request?:object|null, detected?:{hash:string}|null, busy?:boolean,
 *          error?:string, watchError?:boolean, now?:number, locale?:string, icons?:object}} model
 */
export function renderPayView(model) {
  const { phase } = model;
  if (phase === 'invalid') return messageCard('El enlace de pago no es válido', 'Revisa que hayas copiado el enlace completo.', 'error');
  if (phase === 'unconfigured') return messageCard('Pagos no disponibles', 'No se puede consultar la solicitud porque Supabase no está configurado en este sitio.', 'warning');
  if (phase === 'loading') return shell(`<div class="card pay-card" role="status"><span class="loader"></span><h1 id="pay-heading">Cargando solicitud...</h1></div>`);
  if (phase === 'error') return messageCard('No se pudo cargar la solicitud', 'No se pudo consultar la solicitud. Revisa tu conexión e intenta de nuevo.', 'error')
    .replace('<a class="btn btn-outline"', '<button class="btn btn-primary" type="button" data-action="pay-reload">Reintentar</button><a class="btn btn-outline"');
  if (phase === 'notfound' || !model.request) return messageCard('No encontramos esta solicitud', 'El enlace no corresponde a ninguna solicitud de pago.', 'warning');

  const r = model.request;
  const lang = model.locale || 'es';
  const status = effectiveStatus(r, model.now ?? Date.now());
  const [tagClass, tagText] = STATUS_TAG[status];
  let uri = '';
  try { uri = payUri(r); } catch { return messageCard('El enlace de pago no es válido', 'Revisa que hayas copiado el enlace completo.', 'error'); }
  const payable = status === 'pending';
  const detected = model.detected?.hash ? model.detected : null;
  const business = r.businessName ? e(r.businessName) : 'Comercio no indicado';

  const verified = r.walletVerified
    ? `<span class="tag confirmed" id="pay-verified">Billetera verificada</span>`
    : `<span class="tag gray" id="pay-unverified">Billetera no verificada</span>`;
  const verifyNote = r.walletVerified
    ? ''
    : noticeBlock('warning', '', 'Esta billetera no ha sido verificada por AYNQORA. Comprueba la dirección de destino antes de pagar.');

  let live = '';
  if (status === 'pending' && detected) {
    live = noticeBlock('', '', 'Pago detectado en Stellar. El comercio lo confirmará en breve.')
      + `<a class="text-link" href="${e(explorerTx(detected.hash))}" target="_blank" rel="noopener noreferrer">Ver transacción</a>`;
  } else if (status === 'pending') {
    live = noticeBlock(model.watchError ? 'warning' : '', '', model.watchError
      ? 'No se pudo consultar Stellar. Reintentando...'
      : 'Esperando el pago. Buscamos tu transacción en Stellar cada 5 segundos.');
  } else {
    const [text, kind] = STATUS_MESSAGE[status];
    live = noticeBlock(kind, '', text);
  }

  return shell(`<div class="card pay-card">
    <div class="pay-head"><div><span class="kicker">Solicitud de pago</span><h1 id="pay-heading">${business}</h1></div><span class="tag ${tagClass}" id="pay-status">${tagText}</span></div>
    <p class="pay-amount" aria-label="Monto a pagar"><strong>${e(formatAmount(r.amount, 2, 7, lang))}</strong> <span>${e(r.assetCode)}</span></p>
    <div class="details pay-details">
      <div><span>Concepto</span><strong>${r.concept ? e(r.concept) : '&mdash;'}</strong></div>
      <div><span>Vence</span><strong>${e(formatDate(r.expiresAt, lang))}</strong></div>
      <div><span>Red</span><strong>Stellar Testnet</strong></div>
      <div><span>Referencia</span><strong class="memo">${e(r.memo)}</strong></div>
      <div><span>Destino</span><strong class="memo"><a class="text-link" href="${e(explorerAccount(r.address))}" target="_blank" rel="noopener noreferrer">${e(shorten(r.address, 8, 6))}</a></strong></div>
    </div>
    <div class="pay-trust">${verified}</div>
    ${verifyNote}
    ${payable ? `<div class="qr pay-qr" id="pay-qr" aria-label="Código QR de la solicitud SEP-7"><p class="tiny" style="text-align:center">Preparando QR...</p></div>
    <p class="tiny" style="text-align:center">Escanea el QR con una billetera Stellar compatible o paga directamente con tu billetera Varial.</p>` : ''}
    ${model.error ? noticeBlock('error', '', e(model.error)) : ''}
    ${live}
    <div class="form-buttons">
      ${payable && !detected ? `<button class="btn btn-primary" type="button" data-action="pay-wallet" ${model.busy ? 'disabled' : ''}>${model.busy ? '<span class="loader"></span> Esperando a tu billetera...' : 'Pagar con mi billetera'}</button>` : ''}
      ${payable ? `<button class="btn btn-outline" type="button" data-action="copy" data-copy="${e(uri)}">Copiar enlace SEP-7</button>` : ''}
      <button class="btn btn-soft" type="button" data-action="pay-reload">Actualizar estado</button>
    </div>
    <p class="tiny">Stellar Testnet usa activos sin valor monetario. Nunca compartas claves secretas ni frases de recuperación.</p>
  </div>`);
}

export function drawPayQr(element, request, win = globalThis.window) {
  if (!element) return;
  try {
    const uri = payUri(request);
    if (typeof win?.QRCode !== 'function') {
      element.innerHTML = '<p class="tiny" style="text-align:center">El generador QR no está disponible. Copia el enlace SEP-7.</p>';
      return;
    }
    element.replaceChildren();
    new win.QRCode(element, { text: uri, width: 205, height: 205, colorDark: '#0b1f3e', colorLight: '#ffffff', correctLevel: win.QRCode.CorrectLevel?.M });
  } catch {
    element.innerHTML = '<p class="tiny">El QR no pudo generarse. Copia el enlace SEP-7.</p>';
  }
}
