import { icon } from './icons.js';
import { fetchAccountSnapshot, verifyRequest } from './stellar.js';
import {
  isPublicKey, isTransactionHash, cleanAmount, formatAmount, formatDate,
  shorten, escapeHtml as e, makePaymentUri, uniqueRequestId, makeMemo,
  explorerAccount, explorerTx,
} from './utils.js';

const app = document.querySelector('#app');
const toastNode = document.querySelector('#toast');
const KEY_ADDRESS = 'aynqora_testnet_address_v1';
const KEY_REQUESTS = 'aynqora_requests_v1';
const NAV = [
  ['overview','Resumen','home'],
  ['requests','Solicitudes de cobro','request'],
  ['send','Enviar pago','send'],
  ['transactions','Movimientos','activity'],
  ['wallet','Billetera','wallet'],
];
const readStored = (key, fallback) => {
  try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; }
};
const savedAddress = readStored(KEY_ADDRESS,'');
const requestsRaw = readStored(KEY_REQUESTS,[]);
const state = {
  route:'', menu:false, activeRequest:null, account:isPublicKey(savedAddress) ? savedAddress : '',
  snapshot:null, isLoading:false, error:'', isVerifying:'',
  requests:Array.isArray(requestsRaw) ? requestsRaw.filter(item => item && isPublicKey(item.address) && typeof item.id === 'string').slice(0,200) : [],
  sendUri:'', sendDestination:'', sendAmount:'',
};
let toastTimer;
let lastFocused = null;

function notify(message) {
  toastNode.textContent = message;
  toastNode.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastNode.classList.remove('show'), 3600);
}
function saveRequests() {localStorage.setItem(KEY_REQUESTS,JSON.stringify(state.requests.slice(0,200)));}
function logo() {return `<img class="logo-img" src="./assets/aynqora-original-mark.png" alt="Isotipo original de AYNQORA" /><span class="logo-word">AYNQORA</span>`;}
function route() {
  const hash = location.hash.replace(/^#\/?/,'');
  if (hash.startsWith('app/')) {
    const name=hash.slice(4).split('?')[0];
    return NAV.some(item=>item[0]===name) ? name : 'overview';
  }
  return 'landing';
}
function viewUrl(page) {return page === 'landing' ? '#/' : `#/app/${page}`;}
function header() {
  return `<header class="site-header">
    <div class="header-inner">
      <button type="button" class="icon-button" id="menu-trigger" data-action="toggle-menu" aria-label="Abrir menu" aria-expanded="${state.menu}" aria-controls="site-menu">${icon('menu',23)}</button>
      <span class="header-divider" aria-hidden="true"></span>
      <a class="logo-link" href="#/" aria-label="AYNQORA, inicio">${logo()}</a>
      <div class="header-spacer"></div>
      ${state.route !== 'landing' ? `<span class="network-pill"><span class="live-dot"></span> Stellar Testnet</span>`:''}
      <div class="header-actions">
        <a class="btn btn-outline btn-small" href="${viewUrl(state.route === 'landing' ? 'overview' : 'wallet')}">${icon('wallet',17)} <span class="hide-mobile">${state.account ? 'Mi billetera' : 'Conectar billetera'}</span></a>
        ${state.route === 'landing' ? `<a class="btn btn-primary btn-small" href="#/app/overview">Abrir panel ${icon('arrow',16)}</a>` : ''}
      </div>
    </div>
  </header>`;
}
function drawer() {
  if (!state.menu) return '';
  const items = [['landing','Inicio web','home'],...NAV];
  return `<div class="drawer-shade" data-action="close-menu"></div><aside id="site-menu" class="drawer" role="dialog" aria-modal="true" aria-label="Menu de navegacion">
    <div class="drawer-top"><a class="logo-link" href="#/">${logo()}</a><button class="icon-button" type="button" data-action="close-menu" aria-label="Cerrar menu">${icon('close')}</button></div>
    <nav class="drawer-nav" aria-label="Menu principal">
      ${items.map(([page,label,ico],index) => `${index===1?'<div class="drawer-sep"></div>':''}<a class="nav-link ${state.route===page?'active':''}" href="${viewUrl(page)}" data-nav="true" ${state.route===page?'aria-current="page"':''}>${icon(ico,20)}${label}</a>`).join('')}
    </nav>
    <div class="drawer-footer"><span class="tag"><span class="live-dot"></span> Stellar Testnet</span><p>AYNQORA v0.1 funciona en un entorno de pruebas. No utiliza dinero real ni solicita claves privadas.</p></div>
  </aside>`;
}
function footer() {
  return `<footer class="footer"><div class="container footer-inner"><a class="logo-link" href="#/">${logo()}</a><p>AYNQORA v0.1 &middot; Stellar Testnet &middot; Prototipo funcional</p><a href="https://developers.stellar.org/" target="_blank" rel="noopener noreferrer">Documentacion Stellar ${icon('external',14)}</a></div></footer>`;
}
function landing() {
  return `<main class="main">
    <section class="hero"><div class="container hero-grid">
      <div class="hero-copy">
        <span class="tag">${icon('globe',16)} Plataforma de pagos sobre Stellar</span>
        <h1>Tus pagos,<span>sin fronteras.</span></h1>
        <p class="hero-description">Solicita cobros, consulta movimientos reales y comparte pagos verificables en Stellar. Una experiencia financiera clara para personas y negocios.</p>
        <div class="hero-actions"><a class="btn btn-primary" href="#/app/overview">Explorar AYNQORA ${icon('arrow',19)}</a><button class="btn btn-outline" type="button" data-action="scroll-features">Conocer funciones ${icon('back',16)}</button></div>
        <div class="hero-facts"><span>${icon('check',17)} Datos reales de Testnet</span><span>${icon('check',17)} Sin custodia de claves</span><span>${icon('check',17)} Solicitudes SEP-7</span></div>
      </div>
      <div class="hero-stage" aria-label="Vista ilustrativa de un flujo de cobro">
        <div class="big-blob"></div>
        <div class="hero-demo">
          <div class="demo-top"><span class="brand-mini"><img src="./assets/aynqora-original-mark.png" alt="" width="32" height="28" /> AYNQORA</span><span class="tag">${icon('shield',14)} Testnet</span></div>
          <div class="demo-accent"><p style="color:#b8d8db;font-size:.82rem;margin-bottom:8px">Un flujo pensado para cobrar</p><h3 style="font-size:1.65rem;position:relative;z-index:1">Crea. Comparte.<br>Verifica.</h3><p style="margin-top:12px;max-width:245px;line-height:1.65;font-size:.82rem;color:#d0e5e8;position:relative;z-index:1">De la solicitud a la consulta en blockchain, todo en un mismo espacio.</p></div>
          <div class="demo-steps"><div class="demo-step">${icon('request',23)} Solicitar</div><div class="demo-step">${icon('send',23)} Compartir</div><div class="demo-step">${icon('check',23)} Verificar</div></div>
        </div>
        <div class="float-note"><span class="tag confirmed">${icon('check',14)} Verificable</span><strong>Operaciones en Stellar</strong></div>
      </div>
    </div></section>
    <section class="section" id="funciones"><div class="container">
      <div class="section-heading"><span class="kicker">Herramientas principales</span><h2>Solo lo que necesitas para mover valor.</h2><p>Una base funcional y transparente, dise&ntilde;ada alrededor de pagos y solicitudes.</p></div>
      <div class="feature-grid">
        <article class="card feature"><div class="feature-icon">${icon('request',26)}</div><h3>Solicitudes de cobro</h3><p>Genera enlaces compatibles con SEP-7 y c&oacute;digos QR para compartirlos con una billetera Stellar compatible.</p><a class="text-link" href="#/app/requests">Crear una solicitud ${icon('arrow',16)}</a></article>
        <article class="card feature"><div class="feature-icon">${icon('activity',26)}</div><h3>Movimientos verificables</h3><p>Consulta pagos reales de Stellar Testnet, identifica entradas y salidas y abre cada transacci&oacute;n en un explorador.</p><a class="text-link" href="#/app/transactions">Ver movimientos ${icon('arrow',16)}</a></article>
        <article class="card feature"><div class="feature-icon">${icon('wallet',26)}</div><h3>Billetera sin custodia</h3><p>Consulta una direcci&oacute;n p&uacute;blica sin entregar claves secretas. AYNQORA no almacena credenciales de tu billetera.</p><a class="text-link" href="#/app/wallet">Vincular una direcci&oacute;n ${icon('arrow',16)}</a></article>
      </div>
    </div></section>
    <section class="section" style="padding-top:0"><div class="container"><div class="band"><div style="position:relative;z-index:1"><span class="kicker" style="color:#79dfd2">Desarrollado para Stellar</span><h2>De una idea a una operaci&oacute;n verificable.</h2><p>Primera versi&oacute;n disponible para probar con cuentas de la red Testnet.</p></div><a class="btn btn-primary" href="#/app/overview" style="position:relative;z-index:1">Abrir panel ${icon('arrow',18)}</a></div></div></section>
  </main>${footer()}`;
}
function pageHeader(kicker,title,description,right='') {
  return `<div class="page-header"><div><span class="eyebrow">${kicker}</span><h1>${title}</h1><p>${description}</p></div>${right}</div>`;
}
function statusNote() {
  return `<div class="notice status-banner">${icon('info',20)} <div><strong>Entorno de pruebas.</strong> AYNQORA consulta Stellar Testnet. Los activos y transacciones de esta red no representan dinero real. No ingreses claves secretas.</div></div>`;
}
function empty(message,title='Todavia no hay datos') {
  return `<div class="empty">${icon('wallet',27)}<strong>${title}</strong><p>${message}</p></div>`;
}
function txRows(limit=6) {
  if (!state.snapshot?.payments?.length) return empty('Cuando conectes una direcci&oacute;n activa, aqu&iacute; aparecer&aacute;n pagos reales obtenidos de Stellar Testnet.','Sin movimientos disponibles');
  return `<div class="rowlist">${state.snapshot.payments.slice(0,limit).map(p => {
    const isIn=p.direction==='received';
    return `<a class="transaction-row" href="${explorerTx(p.hash)}" target="_blank" rel="noopener noreferrer" title="Ver transaccion en Stellar Expert"><span class="transaction-icon ${isIn?'':'sent'}">${icon(isIn?'arrow':'send',19)}</span><span class="transaction-info"><strong>${isIn?'Pago recibido':'Pago enviado'}</strong><span>${e(shorten(p.other))} &middot; ${e(formatDate(p.timestamp))}</span></span><span class="transaction-amount"><strong class="${isIn?'positive':''}">${isIn?'+':'-'}${e(formatAmount(p.amount))} ${e(p.asset)}</strong><span>Ver en Explorer ${icon('external',11)}</span></span></a>`;
  }).join('')}</div>`;
}
function overview() {
  const balances = state.snapshot?.balances || [];
  const first=balances.find(b=>b.code==='XLM') || balances[0];
  const shown=first ? `${formatAmount(first.amount)} ${first.code}`:'--';
  const count=state.snapshot?.payments?.length || 0;
  return `${pageHeader('Tu espacio financiero','Resumen financiero','Consulta y administra tus cobros en la red de pruebas de Stellar.',`<button class="btn btn-outline btn-small" data-action="refresh" ${state.isLoading||!state.account?'disabled':''}>${state.isLoading?'<span class="loader"></span>':icon('refresh',17)} Actualizar</button>`)}
  ${statusNote()}
  ${state.error ? `<div class="notice error status-banner">${icon('info')} ${e(state.error)}</div>`:''}
  <section class="account-hero">
    <div class="balance-hero"><p>${state.account?'Saldo de la cuenta':'Sin billetera vinculada'}</p><h2>${e(state.isLoading?'Consultando...':shown)}</h2><p style="margin-top:8px;position:relative;z-index:1">${state.account ? `Cuenta: ${e(shorten(state.account,9,7))}`:'Vincula una direcci&oacute;n p&uacute;blica para ver tus datos.'}</p><div class="hero-bottom"><a href="#/app/wallet" class="btn btn-primary btn-small">${icon('wallet',16)} ${state.account?'Administrar billetera':'Vincular billetera'}</a>${state.account?`<button class="btn btn-outline btn-small" data-action="copy" data-copy="${e(state.account)}">${icon('copy',14)} Copiar</button>`:''}</div></div>
    <div class="actions-stack"><a href="#/app/requests" class="action-tile teal"><div class="action-copy"><span class="square">${icon('request',27)}</span><div><h3>Cobrar</h3><p>Crear solicitud de pago</p></div></div>${icon('arrow',21)}</a><a href="#/app/send" class="action-tile"><div class="action-copy"><span class="square">${icon('send',25)}</span><div><h3>Enviar</h3><p>Preparar pago con una billetera</p></div></div>${icon('arrow',20)}</a></div>
  </section>
  <div class="summary-grid">
    <article class="card metric"><span class="metric-icon">${icon('wallet',24)}</span><div><p>Activos en cuenta</p><strong>${state.snapshot ? balances.length : '--'}</strong></div></article>
    <article class="card metric"><span class="metric-icon">${icon('activity',24)}</span><div><p>Pagos recientes</p><strong>${state.snapshot ? count : '--'}</strong></div></article>
    <article class="card metric"><span class="metric-icon">${icon('request',24)}</span><div><p>Solicitudes locales</p><strong>${state.account?state.requests.filter(r=>r.address===state.account).length:'--'}</strong></div></article>
  </div>
  <div class="dashboard-bottom">
    <article class="card panel"><div class="card-head"><h3>Movimientos recientes</h3><a class="text-link" href="#/app/transactions">Ver todos ${icon('arrow',15)}</a></div>${txRows(5)}</article>
    <article class="card panel stellar-card"><span class="tag">${icon('shield',15)} Red verificada</span><div class="symbol">Stellar Testnet</div><p>Solo mostramos informaci&oacute;n procedente de las consultas a la red. La generaci&oacute;n de una solicitud no significa que el pago se haya recibido.</p><div class="detail-line"><strong>Privacidad por dise&ntilde;o</strong><br>AYNQORA no solicita ni guarda tu clave secreta. Las solicitudes se conservan en este navegador.</div></article>
  </div>`;
}
function assetOptions() {
  const choices=[{code:'XLM',issuer:''}, ...(state.snapshot?.balances||[]).filter(b=>b.code!=='XLM')];
  const used=new Set();
  return choices.filter(b=>{const k=b.code+':'+b.issuer;if(used.has(k))return false;used.add(k);return true;}).map(b=>`<option value="${e(`${b.code}:${b.issuer}`)}">${e(b.code)}${b.issuer?` (${e(shorten(b.issuer,5,4))})`:''}</option>`).join('');
}
function requests() {
  const list=state.requests.filter(r=>r.address===state.account);
  return `${pageHeader('Cobros','Solicitudes de pago','Genera una solicitud SEP-7, comp&aacute;rtela y verifica su recepci&oacute;n en Stellar.')}
  ${statusNote()}
  <div class="dashboard-bottom" style="grid-template-columns:minmax(0,1fr) minmax(0,.9fr);align-items:start">
    <div class="card form-panel"><div class="card-head"><h3>Nueva solicitud</h3><span class="tag">SEP-7</span></div>
      ${!state.account?`<div class="notice warning" style="margin-bottom:22px">${icon('info')} Primero <a class="text-link" href="#/app/wallet">vincula tu direcci&oacute;n p&uacute;blica</a> para indicar d&oacute;nde recibir los pagos.</div>`:''}
      <form id="create-form">
        <div class="field"><label for="receive-address">Direcci&oacute;n de destino</label><input id="receive-address" name="address" value="${e(state.account)}" readonly placeholder="Vincula una direccion primero" required /></div>
        <div class="form-grid"><div class="field"><label for="request-amount">Monto</label><input id="request-amount" name="amount" inputmode="decimal" placeholder="Ej. 25.50" required maxlength="20" /></div><div class="field"><label for="request-asset">Activo</label><select id="request-asset" name="asset">${assetOptions()}</select></div></div>
        <div class="field"><label for="request-concept">Concepto (solo visible en tu navegador)</label><input id="request-concept" name="concept" maxlength="90" placeholder="Ej. Pago de pedido" /><small>La referencia de conciliaci&oacute;n se generar&aacute; autom&aacute;ticamente.</small></div>
        <button class="btn btn-primary full" type="submit" ${!state.account?'disabled':''}>${icon('plus',18)} Crear solicitud de cobro</button>
      </form>
    </div>
    <div class="card panel"><div class="card-head"><h3>Solicitudes guardadas</h3><span class="tag gray">${list.length} en este navegador</span></div>
      ${list.length?`<div class="request-list">${list.slice(0,15).map(r=>`<article class="request-item" style="border:1px solid var(--line);border-radius:16px"><div><span class="tag ${r.status==='paid'?'confirmed':'pending'}">${r.status==='paid'?'Pago verificado':'Pendiente'}</span><h3>${e(formatAmount(r.amount))} ${e(r.assetCode)}</h3><p>${e(r.concept||'Solicitud de pago')}<br>${e(formatDate(r.createdAt))}</p></div><div class="request-actions"><button class="btn btn-outline btn-small" data-action="details" data-id="${e(r.id)}">${icon('external',14)} Ver</button><button class="btn btn-soft btn-small" data-action="verify" data-id="${e(r.id)}" ${state.isVerifying===r.id?'disabled':''}>${state.isVerifying===r.id?'<span class="loader"></span>':icon('refresh',14)} Verificar</button></div></article>`).join('')}</div>`:empty('Crea tu primera solicitud. Quedar&aacute; almacenada localmente hasta que limpies los datos del navegador.','Sin solicitudes todav\u00eda')}
    </div>
  </div>`;
}
function sendPage() {
  return `${pageHeader('Transferencias','Enviar un pago','Prepara un enlace SEP-7 para abrir el pago en una billetera Stellar compatible.')}
  ${statusNote()}
  <div class="card form-panel narrow"><div class="card-head"><h3>Datos del pago</h3><span class="tag gold">Stellar Testnet</span></div>
    <div class="notice warning" style="margin-bottom:23px">${icon('info',20)} AYNQORA no firma ni env&iacute;a fondos autom&aacute;ticamente. Tu billetera compatible mostrar&aacute; el pago para que lo revises y autorices.</div>
    <form id="send-form">
      <div class="field"><label for="send-dest">Direcci&oacute;n p&uacute;blica de destino</label><input id="send-dest" name="destination" placeholder="G..." maxlength="56" required spellcheck="false" autocomplete="off" /></div>
      <div class="form-grid"><div class="field"><label for="send-amount">Monto en XLM</label><input id="send-amount" name="amount" inputmode="decimal" placeholder="Ej. 10.00" required maxlength="20" /></div><div class="field"><label for="send-memo">Referencia opcional</label><input id="send-memo" name="memo" maxlength="28" placeholder="Ej. Orden 1042" /></div></div>
      <button class="btn btn-primary" type="submit">${icon('send',18)} Preparar pago</button>
    </form>
    ${state.sendUri?`<div style="border-top:1px solid var(--line);margin-top:25px;padding-top:25px;display:grid;gap:14px"><span class="tag confirmed">Solicitud lista para revisar</span><p class="tiny">Destino: ${e(shorten(state.sendDestination,12,11))} &middot; ${e(state.sendAmount)} XLM</p><div class="form-buttons" style="margin-top:0"><a class="btn btn-primary" href="${e(state.sendUri)}">Abrir en billetera ${icon('external',16)}</a><button class="btn btn-outline" data-action="copy" data-copy="${e(state.sendUri)}">${icon('copy',16)} Copiar enlace</button></div><p class="tiny">Solo una billetera compatible con SEP-7 puede procesar esta solicitud. El pago no se considerar&aacute; enviado hasta que confirmes la transacci&oacute;n en la red.</p></div>`:''}
  </div>`;
}
function transactions() {
  return `${pageHeader('Actividad','Movimientos','Transacciones consultadas directamente desde Stellar Testnet.',`<button class="btn btn-outline btn-small" data-action="refresh" ${state.isLoading||!state.account?'disabled':''}>${icon('refresh',16)} Actualizar</button>`)}
    ${statusNote()}${state.error?`<div class="notice error status-banner">${icon('info')} ${e(state.error)}</div>`:''}
    <article class="card panel"><div class="card-head"><h3>Pagos registrados en la red</h3><span class="tag gray">${state.snapshot?.payments?.length??0} movimientos consultados</span></div>${txRows(25)}</article>
    <p class="tiny" style="margin-top:15px">Se muestran hasta 25 operaciones de tipo pago asociadas a la cuenta. La consulta no incluye todas las operaciones de contratos, trades o ajustes de red.</p>`;
}
function walletPage() {
  const balances=state.snapshot?.balances||[];
  return `${pageHeader('Billetera','Tu cuenta en Stellar','Vincula una direcci&oacute;n p&uacute;blica para consultar balances y operaciones sin entregar claves secretas.')}
    ${statusNote()}
    <div class="dashboard-bottom" style="grid-template-columns:minmax(0,1.03fr) minmax(0,.97fr);align-items:start">
      <div class="card form-panel"><div class="card-head"><h3>Direcci&oacute;n de consulta</h3><span class="tag gold">Solo lectura</span></div>
        <form id="address-form"><div class="field"><label for="wallet-address">Clave p&uacute;blica Stellar (G...)</label><input id="wallet-address" name="address" value="${e(state.account)}" maxlength="56" spellcheck="false" autocomplete="off" placeholder="Ej. G..." required /><small>Introduce exclusivamente una direcci&oacute;n p&uacute;blica. Nunca escribas tu clave secreta (S...) ni frase de recuperaci&oacute;n.</small></div><div class="form-buttons"><button class="btn btn-primary" type="submit">${icon('wallet',17)} Consultar billetera</button><button class="btn btn-outline" type="button" data-action="wallet-connect">Conectar extensi&oacute;n</button></div></form>
        ${state.account?`<div style="margin-top:22px;display:grid;gap:11px"><div class="address-box">${e(state.account)}</div><div class="form-buttons" style="margin-top:0"><button class="btn btn-soft btn-small" data-action="copy" data-copy="${e(state.account)}">${icon('copy',15)} Copiar direcci&oacute;n</button><a class="btn btn-outline btn-small" href="${explorerAccount(state.account)}" target="_blank" rel="noopener noreferrer">${icon('external',15)} Ver en Explorer</a><button class="btn btn-ghost btn-small" data-action="forget">Desvincular</button></div></div>`:''}
        ${state.error?`<div class="notice error" style="margin-top:20px">${icon('info',17)} ${e(state.error)}</div>`:''}
      </div>
      <div class="card panel"><div class="card-head"><h3>Activos disponibles</h3><span class="tag">Testnet</span></div>
        ${balances.length?`<div class="asset-grid">${balances.map(b=>`<div class="asset"><span>${e(b.code)}${b.issuer?' &middot; activo emitido':''}</span><strong>${e(formatAmount(b.amount,2,7))}</strong>${b.issuer?`<span title="${e(b.issuer)}">Emisor: ${e(shorten(b.issuer,5,5))}</span>`:'<span>Activo nativo de Stellar</span>'}</div>`).join('')}</div>`:empty('Vincula una cuenta activa para mostrar saldos consultados en vivo.','Sin balances consultados')}
        <div class="notice" style="margin-top:15px">${icon('shield',20)} La clave p&uacute;blica permite ver informaci&oacute;n de la cuenta, pero nunca autoriza por s&iacute; sola a mover sus fondos.</div>
      </div>
    </div>`;
}
function modal() {
  if (!state.activeRequest) return '';
  const r = state.requests.find(x=>x.id===state.activeRequest);
  if (!r) return '';
  const uri=makePaymentUri({address:r.address,amount:r.amount,memo:r.memo,assetCode:r.assetCode,assetIssuer:r.assetIssuer});
  return `<div class="modal-shade" data-action="close-modal"><section role="dialog" aria-modal="true" aria-label="Detalle de solicitud" class="modal" id="request-modal" tabindex="-1">
      <div class="modal-top"><div><span class="kicker">Solicitud de cobro</span><h2>${e(formatAmount(r.amount))} ${e(r.assetCode)}</h2></div><button class="icon-button" data-action="close-modal" aria-label="Cerrar detalle">${icon('close')}</button></div>
      <div class="qr" id="request-qr" aria-label="Codigo QR de solicitud SEP-7"><p class="tiny" style="text-align:center">Preparando QR...</p></div>
      <div class="details"><div><span>Concepto</span><strong>${e(r.concept||'Cobro')}</strong></div><div><span>Red</span><strong>Stellar Testnet</strong></div><div><span>Estado</span><strong>${r.status==='paid'?'Verificado':'Pendiente de verificar'}</strong></div><div><span>Referencia</span><strong class="memo">${e(r.memo)}</strong></div></div>
      ${r.hash?`<a class="text-link" style="margin-top:13px" href="${explorerTx(r.hash)}" target="_blank" rel="noopener noreferrer">Ver transacci&oacute;n confirmada ${icon('external',15)}</a>`:''}
      <div class="form-buttons"><button class="btn btn-primary" data-action="copy" data-copy="${e(uri)}">${icon('copy',16)} Copiar enlace SEP-7</button><button class="btn btn-outline" data-action="verify" data-id="${e(r.id)}">${icon('refresh',16)} Verificar</button></div>
      <p class="tiny" style="margin-top:15px">El QR codifica una URI SEP-7 de pago en Testnet. Abrirla no equivale a confirmar un pago.</p>
    </section></div>`;
}
function drawQr() {
  const r = state.requests.find(x=>x.id===state.activeRequest);
  const element=document.querySelector('#request-qr');
  if (!r || !element) return;
  try {
    if (typeof window.QRCode !== 'function') {
      element.innerHTML='<p class="tiny" style="text-align:center">El generador QR no est&aacute; disponible sin conexi&oacute;n al proveedor. Puedes copiar el enlace SEP-7.</p>';
      return;
    }
    element.replaceChildren();
    new window.QRCode(element,{text:makePaymentUri({address:r.address,amount:r.amount,memo:r.memo,assetCode:r.assetCode,assetIssuer:r.assetIssuer}),width:205,height:205,colorDark:'#0b1f3e',colorLight:'#ffffff',correctLevel:window.QRCode.CorrectLevel?.M});
  } catch {
    element.innerHTML='<p class="tiny">El QR no pudo generarse. Copia el enlace SEP-7.</p>';
  }
}
function render() {
  state.route=route();
  const views={landing,overview,requests,send:sendPage,transactions,wallet:walletPage};
  const page=(views[state.route]||landing)();
  app.innerHTML=header()+drawer()+(state.route==='landing'?page:`<main class="main app-main"><div class="container">${page}</div></main>`)+modal();
  document.body.classList.toggle('no-scroll',state.menu || !!state.activeRequest);
  if (state.activeRequest) {drawQr();document.querySelector('#request-modal')?.focus();}
  if (state.menu) document.querySelector('.drawer .nav-link')?.focus();
}
async function refreshAccount(address=state.account) {
  if (!isPublicKey(address)) return;
  state.isLoading=true;state.error='';render();
  try {
    const snapshot=await fetchAccountSnapshot(address);
    if (state.account===address) state.snapshot=snapshot;
  } catch (err) {if (state.account===address){state.snapshot=null;state.error=err?.message||'No se pudo obtener la informaci\u00f3n.';}}
  finally {state.isLoading=false;render();}
}
async function copy(value) {
  try {await navigator.clipboard.writeText(value);notify('Copiado al portapapeles.');}
  catch {notify('No se pudo copiar. Selecciona el texto manualmente.');}
}
async function connectWallet() {
  const api=window.freighterApi;
  if (!api || typeof api.isConnected!=='function') {
    notify('No se detecto una extension compatible. Ingresa tu direccion publica.');
    return;
  }
  try {
    const result=await Promise.race([api.isConnected(),new Promise((_,reject)=>setTimeout(()=>reject(new Error('La extensi\u00f3n no respondi\u00f3.')),5000))]);
    if (!result.isConnected) throw new Error('Instala y desbloquea una billetera Stellar compatible.');
    const access=await api.requestAccess();
    if (access.error) throw new Error(access.error.message||'Acceso a la billetera rechazado.');
    if (!isPublicKey(access.address)) throw new Error('La billetera no devolvi\u00f3 una clave p\u00fablica v\u00e1lida.');
    if (typeof api.getNetworkDetails==='function') {
      const network=await api.getNetworkDetails();
      const type=String(network.network||'').toUpperCase();
      if (type && type!=='TESTNET' && network.networkPassphrase!=='Test SDF Network ; September 2015') {
        throw new Error('Cambia tu billetera a Stellar Testnet para continuar.');
      }
    }
    state.account=access.address;
    state.snapshot=null;
    localStorage.setItem(KEY_ADDRESS,JSON.stringify(state.account));
    notify('Direccion publica vinculada para consultas de Testnet.');
    await refreshAccount();
  } catch(err) {notify(err?.message||'No se pudo conectar la billetera.');}
}
async function checkRequest(id) {
  const r=state.requests.find(x=>x.id===id);
  if (!r || state.isVerifying) return;
  state.isVerifying=id;
  render();
  try {
    const proof=await verifyRequest(r);
    if (proof) {r.status='paid';r.hash=proof.hash;r.confirmedAt=proof.confirmedAt;saveRequests();notify('Pago confirmado en Stellar Testnet.');}
    else notify('Aun no encontramos un pago que coincida exactamente.');
  } catch(err) {notify(err?.message||'La verificacion no esta disponible.');}
  finally {state.isVerifying='';render();}
}
document.addEventListener('click',async event => {
  const nav=event.target.closest('a[data-nav]');
  if (nav) {state.menu=false;render();return;}
  const button=event.target.closest('[data-action]');
  if (!button) return;
  const action=button.dataset.action;
  if (action==='close-modal' && event.target!==button && !event.target.closest('button')) return;
  if (['toggle-menu','close-menu','details','close-modal','forget'].includes(action)) {
    if (action==='toggle-menu') {lastFocused=document.activeElement;state.menu=!state.menu;}
    if (action==='close-menu') {state.menu=false;}
    if (action==='details') {lastFocused=document.activeElement;state.activeRequest=button.dataset.id;}
    if (action==='close-modal') {state.activeRequest=null;}
    if (action==='forget') {state.account='';state.snapshot=null;state.error='';localStorage.removeItem(KEY_ADDRESS);notify('Direccion de consulta desvinculada.');}
    render();
    if (!state.menu && !state.activeRequest) (lastFocused?.isConnected?lastFocused:document.querySelector('#menu-trigger'))?.focus();
    return;
  }
  if (action==='scroll-features') {document.querySelector('#funciones')?.scrollIntoView({behavior:'smooth'});return;}
  if (action==='copy') {await copy(button.dataset.copy||'');return;}
  if (action==='refresh') {await refreshAccount();return;}
  if (action==='wallet-connect') {await connectWallet();return;}
  if (action==='verify') {await checkRequest(button.dataset.id);return;}
});
document.addEventListener('keydown',event => {
  if (event.key==='Escape') {if(state.activeRequest){state.activeRequest=null;render();}else if(state.menu){state.menu=false;render();document.querySelector('#menu-trigger')?.focus();}}
  if (event.key==='Tab' && (state.menu||state.activeRequest)) {
    const container=document.querySelector(state.activeRequest?'.modal':'.drawer');
    const focusables=[...container.querySelectorAll('a[href],button:not([disabled]),input:not([disabled]),select:not([disabled])')];
    if (!focusables.length) return;
    const first=focusables[0],last=focusables[focusables.length-1];
    if(event.shiftKey && document.activeElement===first){event.preventDefault();last.focus();}
    else if(!event.shiftKey && document.activeElement===last){event.preventDefault();first.focus();}
  }
});
document.addEventListener('submit',async event => {
  const form=event.target;
  if (!['address-form','create-form','send-form'].includes(form.id)) return;
  event.preventDefault();
  const data=new FormData(form);
  if(form.id==='address-form') {
    const addr=String(data.get('address')||'').trim().toUpperCase();
    if(!isPublicKey(addr)) {notify('La direccion publica debe empezar con G y contener 56 caracteres.');return;}
    state.account=addr;state.snapshot=null;
    localStorage.setItem(KEY_ADDRESS,JSON.stringify(addr));
    await refreshAccount(addr);
    return;
  }
  if(form.id==='create-form') {
    if(!isPublicKey(state.account)) {notify('Vincula una direccion publica antes de cobrar.');return;}
    const amount=cleanAmount(data.get('amount'));
    if(!amount) {notify('Ingresa un monto positivo con hasta siete decimales.');return;}
    const [assetCode,assetIssuer='']=String(data.get('asset')||'XLM:').split(':');
    const concept=String(data.get('concept')||'').trim().slice(0,90);
    const id=uniqueRequestId();
    const item={id,address:state.account,amount,assetCode,assetIssuer,concept,memo:makeMemo(id),createdAt:new Date().toISOString(),status:'pending'};
    try {makePaymentUri(item);} catch(err){notify(err.message);return;}
    state.requests.unshift(item);saveRequests();state.activeRequest=id;
    render();notify('Solicitud creada en este navegador.');
    return;
  }
  if(form.id==='send-form') {
    const destination=String(data.get('destination')||'').trim().toUpperCase();
    const amount=cleanAmount(data.get('amount'));
    const memo=String(data.get('memo')||'').trim();
    try {
      state.sendUri=makePaymentUri({address:destination,amount,memo});
      state.sendDestination=destination;state.sendAmount=amount;
      render();notify('Enlace de pago listo para revisar en tu billetera.');
    } catch(err){notify(err.message||'No se pudo preparar el pago.');}
  }
});
window.addEventListener('hashchange',()=>{state.menu=false;state.activeRequest=null;state.sendUri='';render();window.scrollTo(0,0);});
render();
if(state.account) refreshAccount();