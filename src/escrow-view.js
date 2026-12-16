// HTML for "Cobro con garantia": the public page (#/escrow/<uuid>) and the merchant panel. Pure functions: everything
// shown comes from the arguments, and every dynamic value goes through escapeHtml. Visible texts are Spanish
// i18n keys (translated by applyLanguage after render), so keep each sentence in its own text node.
import { icon } from './icons.js';
import {
  escapeHtml as e, formatAmount, formatDate, shorten, explorerAccount, describeExpiry, countLabel,
} from './utils.js';
import {
  STATUS_TAGS, effectiveEscrowStatus, escrowTimeline, explorerContract, pageActions, panelActions, MAX_DISPUTE_REASON,
} from './escrow.js';

const ESCROW_LIST_LIMIT = 20;
const notice = (kind, body, ico = '') =>
  `<div class="notice${kind ? ' ' + kind : ''}" role="${kind === 'error' ? 'alert' : 'status'}">${ico}<span>${body}</span></div>`;

export const statusTag = (status, id = '') => {
  const [css, label] = STATUS_TAGS[status] || STATUS_TAGS.draft;
  return `<span class="tag${css ? ' ' + css : ''}"${id ? ` id="${id}"` : ''}>${label}</span>`;
};

function messageCard(title, text, kind = '', reload = false) {
  return `<section class="pay-page escrow-page" aria-labelledby="escrow-heading"><div class="card pay-card"><h1 id="escrow-heading">${title}</h1>${notice(kind, text)}<div class="form-buttons">${reload ? '<button class="btn btn-primary" type="button" data-action="escrow-reload">Reintentar</button>' : ''}<a class="btn btn-outline" href="#/">Ir al inicio</a></div></div></section>`;
}

// What the status means for whoever opens the link.
const STATUS_MESSAGES = {
  draft: ['', 'El comercio espera tu pago. Al fondear, tu dinero queda retenido en una garantía hasta que confirmes la entrega.'],
  awaiting_funding: ['', 'La garantía ya fue creada. Falta depositar los fondos.'],
  funded: ['', 'Los fondos están en garantía. El comercio cobra cuando se confirme la entrega.'],
  delivered: ['', 'El comercio indica que ya entregó. Revisa lo recibido y confirma la entrega para liberar el pago.'],
  released: ['', 'La entrega fue confirmada y los fondos pasaron al comercio.'],
  disputed: ['warning', 'Hay una disputa abierta. Los fondos están congelados hasta que un árbitro decida.'],
  resolved: ['', 'Un árbitro resolvió la disputa y repartió los fondos.'],
  cancelled: ['warning', 'El comercio canceló este cobro. No envíes fondos.'],
  expired: ['warning', 'Este cobro venció. Pide un enlace nuevo al comercio.'],
  tampered: ['error', 'Detectamos cambios inesperados en la garantía y se bloqueó por seguridad. No envíes fondos y avisa al comercio.'],
};

const STAGE_TEXT = {
  requesting: 'Preparando la transacción...',
  signing: 'Revisa y firma en tu billetera...',
  submitting: 'Enviando a la red...',
  confirming: 'Esperando la confirmación de la red...',
};
const ACTION_TEXT = {
  deploy: 'Crear la garantía',
  fund: 'Depositar los fondos',
  approve_release: 'Confirmar la entrega',
  dispute: 'Abrir la disputa',
  deliver: 'Marcar la entrega',
};

function timeline(status) {
  const items = escrowTimeline(status).map(({ key, label, state }) =>
    `<li class="escrow-step is-${state}" data-step="${key}"${state === 'current' ? ' aria-current="step"' : ''}><span class="escrow-dot" aria-hidden="true">${state === 'done' ? icon('check', 13) : state === 'alert' ? '!' : ''}</span><span class="escrow-step-label">${label}</span></li>`).join('');
  return `<ol class="escrow-timeline" aria-label="Progreso del cobro">${items}</ol>`;
}

function progress(model) {
  if (!model.busy || !model.stage) return '';
  const { action, index, total, stage } = model.stage;
  return `<div class="escrow-progress" role="status" aria-live="polite"><span class="loader" aria-hidden="true"></span><div>${total > 1 ? `<strong>Paso ${index} de ${total}</strong>` : ''}<span>${ACTION_TEXT[action] || ''}</span><span class="escrow-progress-stage">${STAGE_TEXT[stage] || ''}</span></div></div>`;
}

function readinessBlock(readiness) {
  if (!readiness) return '';
  if (readiness.state === 'no_account') {
    return notice('warning', 'Tu cuenta todavía no está activa en Testnet. Actívala con XLM de prueba desde Billetera y vuelve a intentarlo.', icon('info'));
  }
  if (readiness.state === 'no_trustline') {
    return notice('warning', 'Antes de fondear, habilita USDC en tu cuenta. Es un paso único y reserva 0.5 XLM.', icon('info'));
  }
  if (readiness.state === 'low_balance') {
    return notice('warning', 'Tu saldo de USDC no alcanza para este cobro. Consigue USDC de prueba en el faucet de Circle (elige Stellar Testnet).', icon('info'))
      + '<a class="text-link" href="https://faucet.circle.com" target="_blank" rel="noopener noreferrer">Abrir el faucet de Circle</a>';
  }
  return '';
}

function confirmPanel(model) {
  return `<div class="escrow-panel-box" role="group" aria-labelledby="escrow-confirm-title"><h2 id="escrow-confirm-title">¿Confirmas la entrega?</h2>
    ${notice('warning', 'Al confirmar, los fondos pasan al comercio y no se pueden recuperar. Hazlo solo si recibiste lo acordado.', icon('info'))}
    <div class="form-buttons"><button class="btn btn-primary" type="button" data-action="escrow-confirm-yes" ${model.busy ? 'disabled' : ''}>Sí, confirmar y liberar</button><button class="btn btn-outline" type="button" data-action="escrow-panel-close" ${model.busy ? 'disabled' : ''}>Volver</button></div></div>`;
}

function disputePanel(model) {
  return `<form class="escrow-panel-box" id="escrow-dispute-form" aria-labelledby="escrow-dispute-title"><h2 id="escrow-dispute-title">Abrir una disputa</h2>
    ${notice('warning', 'La disputa congela los fondos hasta que un árbitro decida. Úsala solo si hay un problema real con la entrega.', icon('info'))}
    <div class="field"><label for="escrow-dispute-reason">Motivo de la disputa</label><textarea id="escrow-dispute-reason" name="reason" rows="3" maxlength="${MAX_DISPUTE_REASON}" required placeholder="Cuéntanos qué pasó">${e(model.disputeReason || '')}</textarea><small>Obligatorio. Máximo 500 caracteres.</small></div>
    <div class="form-buttons"><button class="btn btn-primary" type="submit" ${model.busy ? 'disabled' : ''}>Abrir disputa</button><button class="btn btn-outline" type="button" data-action="escrow-panel-close" ${model.busy ? 'disabled' : ''}>Volver</button></div></form>`;
}

function actionButtons(model, actions) {
  const off = model.busy ? 'disabled' : '';
  const out = [];
  for (const action of actions) {
    if (action === 'login') out.push(`<button class="btn btn-primary" type="button" data-action="escrow-login">Iniciar sesión para continuar</button>`);
    if (action === 'connect') out.push(`<button class="btn btn-primary" type="button" data-action="escrow-connect" ${off}>Conectar mi billetera</button>`);
    if (action === 'fund') {
      const blocked = model.readiness?.state === 'no_trustline';
      out.push(blocked
        ? `<button class="btn btn-primary" type="button" data-action="escrow-enable-usdc" ${off}>${model.trustlineBusy ? '<span class="loader"></span> Habilitando USDC...' : 'Habilitar USDC'}</button>`
        : `<button class="btn btn-primary" type="button" data-action="escrow-fund" ${off}>${model.busy ? '<span class="loader"></span> En curso...' : 'Fondear'}</button>`);
    }
    if (action === 'deliver') out.push(`<button class="btn btn-primary" type="button" data-action="escrow-deliver" data-id="${e(model.id || '')}" ${off}>Marcar como entregado</button>`);
    if (action === 'confirm' && model.panel !== 'confirm') out.push(`<button class="btn btn-primary" type="button" data-action="escrow-confirm-open" ${off}>Confirmar entrega</button>`);
    if (action === 'dispute' && model.panel !== 'dispute') out.push(`<button class="btn btn-outline btn-danger" type="button" data-action="escrow-dispute-open" ${off}>Disputar</button>`);
  }
  return out.join('');
}

const EXPLAIN = `<section class="escrow-explain" aria-labelledby="escrow-how"><h2 id="escrow-how">Cómo funciona la garantía</h2>
  <ol class="escrow-how-list">
    <li><strong>Depositas, no pagas todavía.</strong><span>Tu dinero queda retenido en un contrato de garantía; el comercio aún no puede tocarlo.</span></li>
    <li><strong>Confirmas cuando recibes.</strong><span>Cuando tengas lo acordado, confirmas la entrega y el pago pasa al comercio.</span></li>
    <li><strong>Si algo sale mal, disputas.</strong><span>Abres una disputa y los fondos se congelan hasta que un árbitro de AYNQORA decida.</span></li>
  </ol>
  <details class="escrow-risks"><summary>Riesgos que debes conocer</summary><ul>
    <li>Estás en Stellar Testnet: el USDC no tiene valor monetario real.</li>
    <li>Confirmar la entrega es irreversible: el dinero pasa al comercio.</li>
    <li>Si nadie confirma ni disputa, el dinero sigue retenido: no se devuelve solo.</li>
    <li>El árbitro de AYNQORA puede repartir el saldo de una disputa. El proceso es manual y puede tardar.</li>
    <li>El contrato lo gestiona Trustless Work, un servicio en fase beta que puede fallar. Necesitas un poco de XLM de prueba para las comisiones de red.</li>
  </ul></details></section>`;

/**
 * model: { phase, escrow, id, now, locale, role, available, viewerAddress, busy, stage, error, panel, disputeReason,
 *          readiness, trustlineBusy, notice }
 */
export function renderEscrowView(model) {
  const { phase } = model;
  if (phase === 'invalid') return messageCard('El enlace no es válido', 'Revisa que hayas copiado el enlace completo.', 'error');
  if (phase === 'unconfigured') return messageCard('Cobro con garantía no disponible', 'No se puede consultar el cobro porque Supabase no está configurado en este sitio.', 'warning');
  if (phase === 'loading') return `<section class="pay-page escrow-page" aria-labelledby="escrow-heading"><div class="card pay-card" role="status"><span class="loader"></span><h1 id="escrow-heading">Cargando cobro...</h1></div></section>`;
  if (phase === 'error') return messageCard('No se pudo cargar el cobro', 'No se pudo consultar el cobro. Revisa tu conexión e intenta de nuevo.', 'error', true);
  if (phase === 'notfound' || !model.escrow) return messageCard('No encontramos este cobro', 'El enlace no corresponde a ningún cobro con garantía.', 'warning');

  const r = model.escrow;
  const lang = model.locale || 'es';
  const status = effectiveEscrowStatus(r, model.now ?? Date.now());
  const role = model.role || 'anonymous';
  const disabled = model.available === 'disabled';
  const actions = disabled ? [] : pageActions(status, role);
  const [msgKind, msgText] = STATUS_MESSAGES[status] || STATUS_MESSAGES.draft;
  const businessAttr = r.businessName ? ' translate="no"' : '';
  const business = r.businessName ? e(r.businessName) : 'Comercio no indicado';
  const accountLink = key => key ? `<a class="text-link" href="${e(explorerAccount(key))}" target="_blank" rel="noopener noreferrer">${e(shorten(key, 8, 6))}</a>` : '&mdash;';
  const hasAmount = r.amount !== null && r.amount !== undefined && r.amount !== '';
  const verified = r.walletVerified
    ? '<span class="tag confirmed" id="escrow-verified">Billetera verificada</span>'
    : '<span class="tag gray" id="escrow-unverified">Billetera no verificada</span>';

  const roleNote = {
    merchant: notice('', 'Eres el comercio de este cobro. Comparte el enlace con tu cliente y sigue el estado desde tu panel.', icon('info')) + '<a class="text-link" href="#/app/requests">Ir a Solicitudes de cobro</a>',
    unknown: ['awaiting_funding', 'funded', 'delivered'].includes(status) ? notice('', 'Conecta tu billetera para comprobar si eres el pagador de este cobro.', icon('info')) : '',
    other: ['draft', 'awaiting_funding', 'funded', 'delivered'].includes(status) ? notice('warning', 'Esta billetera no puede operar este cobro. Solo la billetera del pagador puede continuar.', icon('info')) : '',
    anonymous: actions.includes('login') ? '<p class="tiny">Necesitas una cuenta de AYNQORA para depositar o confirmar. Al iniciar sesión volverás a esta misma página.</p>' : '',
  }[role] || '';

  const details = [
    ['Concepto', r.concept ? `<span translate="no">${e(r.concept)}</span>` : '&mdash;'],
    status === 'draft' || status === 'expired' ? ['Vence', e(formatDate(r.expiresAt, lang))] : null,
    ['Red', 'Stellar Testnet'],
    ['Comercio', accountLink(r.address)],
    r.payerAddress ? ['Pagador', accountLink(r.payerAddress)] : null,
    r.contractId ? ['Garantía', `<a class="text-link" href="${e(explorerContract(r.contractId))}" target="_blank" rel="noopener noreferrer">${e(shorten(r.contractId, 8, 6))}</a>`] : null,
  ].filter(Boolean).map(([k, v]) => `<div><span>${k}</span><strong${k === 'Concepto' ? '' : ' class="memo"'}>${v}</strong></div>`).join('');

  return `<section class="pay-page escrow-page" aria-labelledby="escrow-heading"><div class="card pay-card escrow-card" data-status="${status}">
    <div class="pay-head"><div><h1 id="escrow-heading"${businessAttr}>${business}</h1></div>${statusTag(status, 'escrow-status')}</div>
    <p class="pay-amount" aria-label="Monto en garantía">${hasAmount ? `<strong>${e(formatAmount(r.amount, 2, 7, lang))}</strong> <span>${e(r.assetCode || '—')}</span>` : '<strong>&mdash;</strong>'}</p>
    <div class="details pay-details">${details}</div>
    <div class="pay-trust">${verified}</div>
    ${r.walletVerified ? '' : notice('warning', 'Esta billetera no ha sido verificada por AYNQORA. Comprueba el nombre del comercio antes de fondear.')}
    ${timeline(status)}
    ${notice(msgKind, msgText)}
    ${disabled ? notice('warning', 'El cobro con garantía no está disponible por ahora, así que no se pueden hacer acciones. Los datos del cobro se siguen mostrando.', icon('info')) : ''}
    ${roleNote}
    ${model.notice ? notice('', e(model.notice)) : ''}
    ${progress(model)}
    ${model.error ? notice('error', e(model.error)) : ''}
    ${readinessBlock(model.readiness)}
    ${model.panel === 'confirm' && actions.includes('confirm') ? confirmPanel(model) : ''}
    ${model.panel === 'dispute' && actions.includes('dispute') ? disputePanel(model) : ''}
    <div class="form-buttons">${actionButtons({ ...model, id: model.id }, actions)}<button class="btn btn-soft" type="button" data-action="escrow-reload" ${model.busy ? 'disabled' : ''}>Actualizar estado</button></div>
    ${EXPLAIN}
    <p class="tiny">Stellar Testnet usa activos sin valor monetario. Nunca compartas claves secretas ni frases de recuperación.</p>
  </div></section>`;
}

// ---- merchant side -------------------------------------------------------

/** Switch "Tipo de cobro" shown at the top of the create form. `lockedReason` disables the escrow option. */
export function escrowKindSwitch({ kind = 'direct', lockedReason = '' } = {}) {
  const lockNote = lockedReason ? `<small class="escrow-lock" id="escrow-kind-note">${lockedReason}</small>` : '';
  return `<fieldset class="pos-choice escrow-kind"><legend>Tipo de cobro</legend><div class="pos-chips">
    <label class="pos-chip"><input type="radio" name="kind" value="direct" ${kind === 'direct' || lockedReason ? 'checked' : ''}><span>Cobro directo</span></label>
    <label class="pos-chip"><input type="radio" name="kind" value="escrow" ${kind === 'escrow' && !lockedReason ? 'checked' : ''} ${lockedReason ? 'disabled aria-describedby="escrow-kind-note"' : ''}><span>Cobro con garantía</span></label>
  </div>${lockNote}</fieldset>
  <div class="notice escrow-create-note" data-escrow-only>${icon('shield', 18)}<span>El cliente deposita el pago en una garantía y tú cobras cuando él confirme la entrega. Solo USDC de Testnet. Tu billetera debe estar verificada y tener USDC habilitado para recibir.</span></div>`;
}

function escrowItem(r, { now, locale, busyId }) {
  const status = effectiveEscrowStatus(r, now);
  const actions = panelActions(status);
  const busy = busyId === r.id;
  const off = busy ? 'disabled' : '';
  const expiry = status === 'draft' ? describeExpiry(r.expiresAt, now) : null;
  const buttons = actions.map(action => ({
    copy: `<button class="btn btn-outline btn-small" type="button" data-action="escrow-copy" data-id="${e(r.id)}">${icon('copy', 14)} Copiar enlace</button>`,
    share: `<button class="btn btn-outline btn-small" type="button" data-action="escrow-share" data-id="${e(r.id)}">${icon('send', 14)} Compartir enlace</button>`,
    open: `<a class="btn btn-outline btn-small" href="#/escrow/${e(r.id)}">${icon('external', 14)} Ver</a>`,
    cancel: `<button class="btn btn-soft btn-small" type="button" data-action="escrow-cancel" data-id="${e(r.id)}" ${off}>Cancelar borrador</button>`,
    deliver: `<button class="btn btn-primary btn-small" type="button" data-action="escrow-deliver" data-id="${e(r.id)}" ${off}>${busy ? '<span class="loader"></span>' : ''} Marcar como entregado</button>`,
  })[action]).join('');
  return `<article class="request-item escrow-item${status === 'expired' ? ' expired' : ''}" data-escrow="${e(r.id)}"><div>${statusTag(status)}<h3>${r.amount === null || r.amount === undefined || r.amount === '' ? '&mdash;' : `${e(formatAmount(r.amount, 2, 7, locale))} ${e(r.assetCode || 'USDC')}`}</h3><p>${r.concept ? `<span translate="no">${e(r.concept)}</span>` : 'Cobro con garantía'}<br>${e(formatDate(r.createdAt, locale))}${expiry ? `<br><span class="expiry${expiry.expired ? ' is-expired' : ''}">${expiry.label}</span>` : ''}</p>${status === 'tampered' ? notice('error', 'Se detectaron cambios inesperados en la garantía. No operes con este cobro.') : ''}</div><div class="request-actions">${buttons}</div></article>`;
}

/**
 * model: { list, available ('enabled'|'disabled'|'unknown'|'error'), loading, refreshing, busyId, now, locale, demo }
 */
export function escrowPanel(model) {
  const { available = 'unknown' } = model;
  const list = (model.list || []).filter(r => r && r.id);
  const header = `<div class="card-head"><div><h3>Cobros con garantía</h3></div><span class="tag gray">${e(countLabel(list.length, 'registrado', 'registrados'))}</span></div>`;
  if (model.demo) return `<div class="card panel escrow-panel" id="escrow-panel">${header}${notice('', 'El cobro con garantía mueve fondos de Testnet y necesita una cuenta. Inicia sesión para usarlo.', icon('info'))}</div>`;
  if (available === 'disabled' || available === 'error') {
    return `<div class="card panel escrow-panel" id="escrow-panel">${header}${notice('warning', available === 'disabled' ? 'El cobro con garantía no está disponible por ahora. El resto de la aplicación funciona con normalidad.' : 'No se pudieron cargar tus cobros con garantía. Inténtalo más tarde.', icon('info'))}</div>`;
  }
  const items = list.length
    ? `<div class="request-list">${list.slice(0, ESCROW_LIST_LIMIT).map(r => escrowItem(r, model)).join('')}</div>${list.length > ESCROW_LIST_LIMIT ? `<p class="tiny">Mostrando ${ESCROW_LIST_LIMIT} de ${list.length}</p>` : ''}`
    : `<p class="tiny">Aún no tienes cobros con garantía. Crea uno con «Cobro con garantía» en el formulario.</p>`;
  return `<div class="card panel escrow-panel" id="escrow-panel">${header}${model.loading ? '<span class="loader"></span>' : items}
    <div class="form-buttons"><button class="btn btn-soft btn-small" type="button" data-action="escrow-refresh" ${model.refreshing ? 'disabled' : ''}>${icon('refresh', 14)} Actualizar estados</button></div></div>`;
}
