// HTML for the "Cobrar" point of sale. Pure functions: everything shown comes from the arguments.
import { icon } from './icons.js';
import { escapeHtml as e } from './utils.js';
import { POS_KEYS, displayAmount } from './pos.js';

const keyButton = key => key === 'backspace'
  ? `<button type="button" class="pos-key pos-key-side" data-action="pos-key" data-key="backspace" aria-label="Borrar el último dígito">${icon('backspace', 26)}</button>`
  : `<button type="button" class="pos-key${key === '.' ? ' pos-key-side' : ''}" data-action="pos-key" data-key="${key}"${key === '.' ? ' aria-label="Punto decimal"' : ''}>${key}</button>`;

const chip = (name, value, label, checked, disabled = false, labelAttr = '') =>
  `<label class="pos-chip${disabled ? ' is-disabled' : ''}"><input type="radio" name="${name}" value="${e(value)}" ${checked ? 'checked' : ''} ${disabled ? 'disabled' : ''}><span ${labelAttr}>${e(label)}</span></label>`;

// Both charging flows share a single navigation entry; older request URLs remain valid.
export function chargeModeNav({quickUrl='#/app/charge',requestsUrl='#/app/requests',active='quick'}={}) {
  const link=(key,href,label)=>`<a class="charge-mode" data-charge-mode="${key}" href="${e(href)}" ${active===key?'aria-current="page"':''}>${label}</a>`;
  return `<nav class="charge-mode-nav" aria-label="Opciones de cobro">${link('quick',quickUrl,'Cobro rápido')}${link('requests',requestsUrl,'Con concepto e historial')}</nav>`;
}

function blockedNotice(blocked) {
  if (blocked === 'wallet') {
    return `<div class="notice warning pos-notice">${icon('info')} <span>Primero conecta tu billetera para indicar dónde recibir los cobros. <a class="text-link" href="#/app/overview?guide">Abrir la guía de inicio</a></span></div>`;
  }
  if (blocked === 'verify') {
    return `<div class="notice warning pos-notice">${icon('info')} <span>Antes de cobrar, <a class="text-link" href="#/app/wallet">verifica la propiedad de tu billetera</a>.</span></div>`;
  }
  return '';
}

/** Shared heading and mode navigation for quick charges and saved requests. */
export function chargeWorkspace({ quickUrl, requestsUrl, active = 'quick', description = '', action = '', content }) {
  const titleId = active === 'quick' ? 'pos-title' : 'charge-requests-title';
  return `<section class="charge-workspace${active === 'quick' ? ' pos' : ''}" aria-labelledby="${titleId}">
    <div class="page-header charge-heading">
      <div>${active === 'requests' ? '<span class="eyebrow">Cobros</span>' : ''}<h1 id="${titleId}">Cobrar</h1></div>
      ${action}
    </div>
    ${chargeModeNav({quickUrl, requestsUrl, active})}
    ${description ? `<p class="charge-description">${description}</p>` : ''}
    ${content}
  </section>`;
}

export function posEntry({ quickUrl = '#/app/charge', requestsUrl = '#/app/requests', networkNotice = 'Stellar Testnet', blocked = '', inactive = false, amount = '', unitLabel = 'XLM', assetKey = 'XLM:', assetOptions = [], currency = '', pricingDown = false, pricingMessage = '', equivalent = '', canGenerate = false, busy = false }) {
  const fiat = [['USD', 'USD'], ['BOB', 'BOB'], ['CLP', 'CLP'], ['CNY', 'CNY'], ['KRW', 'KRW']];
  return chargeWorkspace({
    quickUrl, requestsUrl,
    content: `${blockedNotice(blocked)}
    ${!blocked && inactive ? `<div class="notice warning pos-notice">${icon('info')} <span>Tu cuenta todavía no está activa en Testnet, así que no podrá recibir pagos. <a class="text-link" href="#/app/overview?guide">Actívala desde la guía de inicio</a></span></div>` : ''}
    <div class="pos-panel">
      <div class="pos-screen">
        <div class="pos-caption">
          <span class="pos-screen-label">Monto a cobrar</span>
          <button type="button" class="pos-clear" data-action="pos-clear">Borrar todo</button>
        </div>
        <div class="pos-readout"><output id="pos-amount" class="pos-amount" aria-label="Monto a cobrar">${e(displayAmount(amount))}</output><span id="pos-unit" class="pos-unit">${e(unitLabel)}</span></div>
        <p id="pos-equivalent" class="pos-equivalent" aria-live="polite">${e(equivalent)}</p>
      </div>
      <div class="pos-options">
        <fieldset class="pos-choice"><legend>Recibir en</legend><div class="pos-chips">${assetOptions.map(option => chip('pos-asset', option.key, option.code, option.key === assetKey)).join('')}</div></fieldset>
        <fieldset class="pos-choice"><legend>Ingresar monto en</legend><div class="pos-chips" id="pos-currency-chips">
          ${chip('pos-currency', '', assetKey.split(':')[0], currency === '', false, 'data-pos-unit-label')}
          ${fiat.map(([value, label]) => chip('pos-currency', value, label, currency === value, pricingDown)).join('')}
        </div>
        ${pricingDown ? `<p class="tiny pos-oracle-note" role="status">${e(pricingMessage)}</p>` : ''}</fieldset>
      </div>
      <div class="pos-keypad" role="group" aria-label="Teclado numérico">${POS_KEYS.map(keyButton).join('')}</div>
      <button type="button" class="btn btn-primary pos-generate" data-action="pos-generate" ${canGenerate && !busy ? '' : 'disabled'}>${busy ? '<span class="loader"></span>' : icon('scan', 22)} ${busy ? 'Generando...' : 'Generar QR'}</button>
    </div>
    <p class="pos-network network-note">${e(networkNotice)}</p>`,
  });
}

export function posWaiting({ amountText, assetCode, memo, uri, requestId, equivalent = '', checking = false, helpOpen = false, hashDraft = '' }) {
  return `<div class="pos-fullscreen pos-waiting-screen" id="pos-overlay" role="dialog" aria-modal="true" aria-labelledby="pos-wait-title" tabindex="-1">
    <div class="pos-fs-inner">
      <div class="pos-fs-top"><span class="pos-fs-brand">AYNQORA <small>Stellar Testnet</small></span><button type="button" class="btn btn-outline btn-small pos-fs-cancel" data-action="pos-cancel">${icon('back', 16)} Volver al teclado</button></div>
      <div class="pos-fs-body">
        <p class="pos-fs-kicker">Muestra este código a tu cliente</p>
        <h2 id="pos-wait-title" class="pos-fs-amount">${e(amountText)} <span>${e(assetCode)}</span></h2>
        ${equivalent ? `<p class="pos-fs-equivalent">${e(equivalent)}</p>` : ''}
        <div class="pos-qr" id="pos-qr" role="img" aria-label="Código QR del cobro"><p class="tiny">Preparando QR...</p></div>
        <p class="pos-waiting" role="status"><span class="pos-pulse" aria-hidden="true"></span> Esperando el pago...</p>
        <p class="pos-reference"><span>Referencia</span> <strong>${e(memo)}</strong></p>
        <div class="pos-fs-actions"><button type="button" class="btn btn-outline" data-action="copy" data-copy="${e(uri)}">${icon('copy', 16)} Copiar enlace SEP-7</button></div>
        <details class="pos-help" id="pos-help" ${helpOpen ? 'open' : ''}>
          <summary>¿Problemas con el pago?</summary>
          <div class="pos-help-body">
            <p>Si tu cliente ya pagó y no ves la confirmación, busca el pago ahora o pega el identificador de la transacción que muestra su billetera.</p>
            <button type="button" class="btn btn-soft btn-small" data-action="verify" data-id="${e(requestId)}" ${checking ? 'disabled' : ''}>${checking ? '<span class="loader"></span>' : icon('refresh', 15)} Buscar el pago</button>
            <form id="pos-hash-form" class="pos-hash-form" autocomplete="off">
              <div class="field"><label for="pos-hash">Identificador (hash) de la transacción</label><input id="pos-hash" name="hash" value="${e(hashDraft)}" maxlength="64" spellcheck="false" autocomplete="off" placeholder="64 caracteres hexadecimales" /></div>
              <button type="submit" class="btn btn-outline btn-small" ${checking ? 'disabled' : ''}>${icon('check', 15)} Verificar pago</button>
            </form>
          </div>
        </details>
      </div>
    </div>
  </div>`;
}

export function posPaid({ amountText, assetCode, explorerHref, hashLabel }) {
  return `<div class="pos-fullscreen pos-paid-screen" id="pos-overlay" role="dialog" aria-modal="true" aria-labelledby="pos-paid-title" tabindex="-1">
    <div class="pos-fs-inner">
      <div class="pos-fs-body pos-paid-body">
        <div class="pos-check" aria-hidden="true"><span class="pos-check-disc">${icon('check', 46)}</span></div>
        <h2 id="pos-paid-title" class="pos-paid-title">¡Pago recibido!</h2>
        <p class="pos-paid-amount">${e(amountText)} <span>${e(assetCode)}</span></p>
        <p class="pos-paid-sub">El pago está confirmado en Stellar Testnet.</p>
        ${explorerHref ? `<a class="pos-paid-link" href="${e(explorerHref)}" target="_blank" rel="noopener noreferrer">Ver comprobante ${e(hashLabel)} ${icon('external', 14)}</a>` : ''}
        <div class="pos-fs-actions"><button type="button" class="btn btn-primary pos-new" data-action="pos-new">${icon('plus', 20)} Nuevo cobro</button></div>
      </div>
    </div>
  </div>`;
}
