// HTML for the first-run guide. Pure functions: everything they show comes from the arguments.
import { icon } from './icons.js';
import { escapeHtml as e, shorten } from './utils.js';

export const FRIENDBOT_URL = 'https://friendbot.stellar.org/';
const CHARGE_HREF = '#/app/charge';

const STATUS_TAGS = {
  done: '<span class="tag confirmed">Listo</span>',
  current: '<span class="tag">En curso</span>',
  todo: '<span class="tag gray">Pendiente</span>',
};

const spinner = '<span class="loader"></span>';
const feedback = (text, error = false) => text
  ? `<p class="funding-feedback${error ? ' funding-error' : ''}" role="${error ? 'alert' : 'status'}">${icon(error ? 'info' : 'check', 17)} ${e(text)}</p>`
  : '';

function walletStep(step, ctx) {
  if (!step.linked) {
    return `<p>Elige tu billetera para vincular tu cuenta de Stellar. Nunca te pediremos tus claves secretas.</p>
      <div class="ob-actions"><button type="button" class="btn btn-primary" data-action="wallet-connect">${icon('wallet', 18)} Conectar billetera</button></div>`;
  }
  const account = `<p class="ob-account"><span>Cuenta vinculada</span> <code>${e(shorten(ctx.account, 8, 6))}</code></p>`;
  if (!step.needsVerification) {
    return `${account}<p class="tiny">En el modo de exploración no hace falta verificar la propiedad de la cuenta.</p>`;
  }
  if (step.verified) return `${account}<p class="tiny">Propiedad de la cuenta verificada.</p>`;
  if (ctx.ownershipBlocked) {
    return `${account}<div class="notice warning" role="alert">${icon('info', 18)} <span>${e(ctx.ownershipBlocked)}</span></div>`;
  }
  return `${account}
    <p>Firma un mensaje en tu billetera para demostrar que esta cuenta es tuya. La firma no autoriza pagos ni mueve fondos.</p>
    <div class="ob-actions"><button type="button" class="btn btn-primary" data-action="verify-ownership" ${ctx.ownershipBusy ? 'disabled' : ''}>${ctx.ownershipBusy ? spinner : icon('shield', 17)} ${ctx.ownershipBusy ? 'Esperando firma...' : 'Verificar propiedad'}</button></div>
    ${feedback(ctx.ownershipMessage)}${feedback(ctx.ownershipError, true)}`;
}

function task(done, label, action) {
  return `<li class="ob-task${done ? ' is-done' : ''}"><span class="ob-task-mark" aria-hidden="true">${done ? icon('check', 15) : icon('circle', 15)}</span><span class="ob-task-label">${label}</span>${action ? `<span class="ob-task-action">${action}</span>` : ''}</li>`;
}

function accountStep(step, ctx) {
  if (!step.enabled) return '<p class="tiny">Primero conecta tu billetera en el paso anterior.</p>';
  const fundAction = step.active ? '' : ctx.demo
    ? `<a class="btn btn-primary btn-small" href="${FRIENDBOT_URL}?addr=${encodeURIComponent(ctx.account)}" target="_blank" rel="noopener noreferrer">${icon('external', 15)} Abrir Friendbot</a> <button type="button" class="btn btn-outline btn-small" data-action="refresh" ${ctx.refreshing ? 'disabled' : ''}>${icon('refresh', 15)} Ya la activé, actualizar</button>`
    : `<button type="button" class="btn btn-primary btn-small" data-action="fund-testnet" ${ctx.fundingBusy || ctx.refreshing ? 'disabled' : ''}>${ctx.fundingBusy ? spinner : icon('wallet', 16)} ${ctx.fundingBusy ? 'Activando cuenta...' : 'Solicitar XLM gratis'}</button>`;
  const usdcAction = step.usdcEnabled ? '' : !step.active ? '<span class="tiny">Activa tu cuenta primero.</span>'
    : `<button type="button" class="btn btn-primary btn-small" data-action="enable-usdc" ${ctx.trustlineBusy || ctx.refreshing ? 'disabled' : ''}>${ctx.trustlineBusy ? spinner : icon('wallet', 16)} ${ctx.trustlineBusy ? 'Esperando firma...' : 'Habilitar USDC'}</button>`;
  return `${ctx.demo && !step.active ? '<p class="tiny">En el modo de exploración, Friendbot activa tu cuenta con XLM de prueba sin valor monetario.</p>' : ''}
    <ul class="ob-tasks">
      ${task(step.active, 'Cuenta activa en Testnet', fundAction)}
      ${step.usdcAvailable ? task(step.usdcEnabled, 'USDC habilitado', usdcAction) : ''}
    </ul>
    ${feedback(ctx.fundingMessage)}${feedback(ctx.fundingError, true)}${feedback(ctx.trustlineMessage)}${feedback(ctx.trustlineError, true)}`;
}

function chargeStep(step, ctx) {
  if (step.status === 'done') {
    return `<p>Ya creaste tu primer cobro.</p><div class="ob-actions"><a class="btn btn-outline btn-small" href="${CHARGE_HREF}">${icon('keypad', 16)} Abrir Cobrar</a></div>`;
  }
  if (!step.enabled) return '<p class="tiny">Activa tu cuenta en el paso anterior para poder cobrar.</p>';
  return `<p>Abre el punto de venta, escribe el monto y muestra el código QR a tu cliente.</p>
    <div class="ob-actions"><a class="btn btn-primary" href="${CHARGE_HREF}">${icon('keypad', 18)} Crear primer cobro</a></div>`;
}

const STEP_VIEWS = {
  wallet: { title: ctx => (ctx.demo ? 'Conecta tu billetera' : 'Conecta y verifica tu billetera'), body: walletStep },
  account: { title: () => 'Activa tu cuenta y habilita USDC', body: accountStep },
  charge: { title: () => 'Crea tu primer cobro', body: chargeStep },
};

function stepItem(step, index, ctx) {
  const view = STEP_VIEWS[step.id];
  const showBody = step.status === 'current' || step.status === 'done' || ctx.expandAll;
  return `<li class="ob-step is-${step.status}" ${step.status === 'current' ? 'aria-current="step"' : ''}>
    <span class="ob-marker" aria-hidden="true">${step.status === 'done' ? icon('check', 18) : index + 1}</span>
    <div class="ob-content">
      <h3>${view.title(ctx)} ${STATUS_TAGS[step.status]}</h3>
      ${showBody ? `<div class="ob-detail">${view.body(step, ctx)}</div>` : ''}
    </div>
  </li>`;
}

export function onboardingPanel({ derived, mode = 'steps', ...ctx }) {
  if (mode === 'done') {
    return `<section class="card onboarding is-complete" aria-labelledby="onboarding-title">
      <div class="ob-complete"><span class="ob-complete-mark" aria-hidden="true">${icon('check', 30)}</span>
        <div><h2 id="onboarding-title">¡Todo listo!</h2><p>Tu cuenta está lista para cobrar con QR en Testnet.</p></div>
        <div class="ob-actions"><a class="btn btn-primary" href="${CHARGE_HREF}">${icon('keypad', 18)} Ir a Cobrar</a><button type="button" class="btn btn-outline" data-action="onboarding-close">Cerrar guía</button></div>
      </div></section>`;
  }
  return `<section class="card onboarding" aria-labelledby="onboarding-title">
    <div class="ob-head">
      <div><span class="kicker">Primeros pasos</span><h2 id="onboarding-title">Prepara tu primer cobro en 3 pasos</h2>
        <p class="tiny">Todo ocurre en Testnet, con activos sin valor monetario. Puedes omitir la guía y volver a abrirla cuando quieras.</p></div>
      <div class="ob-meta"><span class="ob-count">${derived.doneCount} de ${derived.total} pasos</span>
        <span class="ob-meter" data-done="${derived.doneCount}" aria-hidden="true"><span></span></span>
        <button type="button" class="btn btn-ghost btn-small" data-action="onboarding-dismiss">Omitir guía</button></div>
    </div>
    <ol class="ob-steps">${derived.steps.map((step, index) => stepItem(step, index, ctx)).join('')}</ol>
  </section>`;
}

export function onboardingReopenButton() {
  return `<button type="button" class="btn btn-outline btn-small" data-action="onboarding-open">${icon('info', 16)} Guía de inicio</button>`;
}
