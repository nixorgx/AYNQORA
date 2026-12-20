// Stateful glue for "Cobro con garantia": owns the escrow state of the merchant panel and of the public page, and
// turns clicks into flows (escrow.js) and views (escrow-view.js). app.js only forwards events and calls render().
import {
  LIVE_STATUSES, MAX_DISPUTE_REASON, classifyEscrowError, effectiveEscrowStatus, escrowLinkFor, loadPublicEscrow,
  payerReadiness, probeEscrowAvailability, rememberReturnHash, runEscrowAction, runFundFlow, viewerRole,
} from './escrow.js';
import { escrowKindSwitch, escrowPanel, renderEscrowView } from './escrow-view.js';
import { cleanAmount, getUsdcIssuer, isPublicKey } from './utils.js';

const PAGE_POLL_MS = 15000;
const PANEL_POLL_MS = 30000;
const MAX_ESCROW_AMOUNT = 1000000;
const UPDATE_ERROR = 'No se pudo actualizar el estado del cobro.';
const freshPage = (id = '') => ({
  id, phase: 'loading', escrow: null, viewerAddress: '', busy: false, stage: null, error: '', notice: '',
  panel: null, disputeReason: '', readiness: null, trustlineBusy: false,
});
const freshPanel = () => ({
  list: [], loaded: false, loading: false, refreshing: false, available: 'unknown', busyId: '', kind: 'direct',
});

/**
 * deps: { database, getToken, getState, render, notify, copy, confirm, publicClient, connectWallet, signXdr,
 *         enableUsdc, fetchSnapshot, getLocation, getStorage, share, now, setTimer, clearTimer, queryForm }
 * getState() -> { user, demo, locale, route, escrowId, account, walletVerified }
 */
export function createEscrowController(deps) {
  const now = () => (deps.now ? deps.now() : Date.now());
  const setTimer = deps.setTimer || ((fn, ms) => setTimeout(fn, ms));
  const clearTimer = deps.clearTimer || (id => clearTimeout(id));
  let page = freshPage();
  let panel = freshPanel();
  let pageTimer = null;
  let panelTimer = null;

  const state = () => deps.getState();
  const api = deps.database;
  const getToken = () => deps.getToken();
  const link = id => escrowLinkFor(id, deps.getLocation?.() || globalThis.location);
  const tr = text => (deps.tr ? deps.tr(text) : text);
  const failure = error => classifyEscrowError(error);

  // ---- availability -------------------------------------------------------
  async function ensureAvailability() {
    if (panel.available !== 'unknown' || !state().user || state().demo) return;
    panel.available = await probeEscrowAvailability({ api, getToken });
    deps.render();
  }
  function lockedReason() {
    if (state().demo) return 'No disponible en el modo explorar: necesita una cuenta.';
    if (panel.available === 'disabled' || panel.available === 'error') return 'No disponible por ahora.';
    return '';
  }

  // ---- merchant panel -----------------------------------------------------
  async function loadMerchant() {
    const { user } = state();
    if (!user || state().demo) return;
    const userId = user.id;
    panel.loading = !panel.loaded;
    try {
      const list = await api.getEscrowRequests(userId);
      if (state().user?.id !== userId) return;
      panel = { ...panel, list, loaded: true, loading: false, available: panel.available === 'error' ? 'unknown' : panel.available };
    } catch {
      if (state().user?.id !== userId) return;
      panel = { ...panel, list: [], loaded: true, loading: false, available: 'error' };
    }
    deps.render();
    if (panel.available !== 'error') void ensureAvailability();
  }

  async function refreshList({ sync = false } = {}) {
    const { user } = state();
    if (!user || panel.refreshing) return;
    panel.refreshing = true;
    deps.render();
    try {
      if (sync && panel.available !== 'disabled') {
        const token = await getToken();
        for (const item of panel.list.filter(x => LIVE_STATUSES.includes(x.status)).slice(0, 10)) {
          try { await api.syncEscrow(token, item.id); } catch (error) { if (error?.code === 'escrow_disabled') { panel.available = 'disabled'; break; } }
        }
      }
      panel.list = await api.getEscrowRequests(user.id);
    } catch { /* the list keeps its previous content */ }
    panel.refreshing = false;
    deps.render();
  }

  async function create({ address, amount, concept, verified = state().walletVerified }) {
    const { user, demo } = state();
    if (demo || !user) { deps.notify('El cobro con garantía necesita una cuenta. Inicia sesión para usarlo.'); return false; }
    if (lockedReason()) { deps.notify('El cobro con garantía no está disponible por ahora.'); return false; }
    if (!isPublicKey(address)) { deps.notify('Vincula una direccion publica antes de cobrar.'); return false; }
    if (!verified) { deps.notify('Verifica la propiedad de tu billetera antes de cobrar.'); return false; }
    const clean = cleanAmount(amount);
    if (!clean) { deps.notify('Ingresa un monto positivo con hasta siete decimales.'); return false; }
    if (Number(clean) > MAX_ESCROW_AMOUNT) { deps.notify('El monto máximo de un cobro con garantía es 1.000.000 USDC.'); return false; }
    try {
      getUsdcIssuer();
      const item = await api.createEscrowRequest(user.id, { id: deps.newId(), address, amount: clean, concept: String(concept || '').trim().slice(0, 90) });
      panel = { ...panel, list: [item, ...panel.list], loaded: true };
      deps.render();
      deps.notify('Cobro con garantía creado. Copia el enlace y compártelo con tu cliente.');
      return true;
    } catch (error) {
      deps.notify(error?.message || 'No se pudo crear el cobro con garantía.');
      return false;
    }
  }

  async function deliver(id) {
    const item = panel.list.find(x => x.id === id) || (page.escrow && page.id === id ? { id, address: page.escrow.address, status: page.escrow.status } : null);
    if (!item || panel.busyId || page.busy) return;
    panel.busyId = id;
    const onPage = state().route === 'escrow' && page.id === id;
    if (onPage) { page.busy = true; page.error = ''; }
    deps.render();
    try {
      const outcome = await runEscrowAction({
        api, getToken, signXdr: deps.signXdr, escrowId: id, action: 'deliver', signer: item.address, status: item.status,
        onStage: () => {},
      });
      deps.notify(outcome.settled ? 'Entrega marcada. El pagador ya puede confirmarla.' : 'Entrega enviada. La red todavía la está confirmando; actualiza en unos segundos.');
    } catch (error) {
      const { message } = failure(error);
      if (state().route === 'escrow') page.error = message;
      deps.notify(message);
    }
    panel.busyId = '';
    if (onPage && page.id === id) page.busy = false;
    await refreshList();
    if (state().route === 'escrow') await loadPage({ keep: true });
  }

  async function cancel(id) {
    const item = panel.list.find(x => x.id === id);
    const userId = state().user?.id;
    if (!item || !userId || panel.busyId) return;
    if (!deps.confirm('¿Cancelar este borrador? El enlace dejará de aceptar fondos.')) return;
    const owned = panel;
    panel.busyId = id;
    deps.render();
    try {
      await api.cancelEscrowRequest(id);
      deps.notify('Borrador cancelado.');
      const list = await api.getEscrowRequests(userId);
      // The session may have ended (sign-out, user switch) during the awaits: never fill another user's panel.
      if (state().user?.id === userId && panel === owned) panel.list = list;
    } catch (error) {
      deps.notify(error?.message || 'No se pudo cancelar el cobro.');
    }
    if (panel === owned) panel.busyId = '';
    deps.render();
  }

  async function share(id) {
    const url = link(id);
    if (typeof deps.share === 'function') {
      try { if (await deps.share({ title: tr('Cobro con garantía AYNQORA'), url })) return; } catch { /* falls back to copy */ }
    }
    await deps.copy(url);
  }

  // ---- public page --------------------------------------------------------
  function isOwner() {
    return page.escrow ? panel.list.some(x => x.id === page.id) : false;
  }
  function currentRole() {
    const { user } = state();
    if (user && !panel.loaded && panel.available !== 'error') return 'checking';
    return viewerRole({ loggedIn: Boolean(user), isOwner: isOwner(), viewerAddress: page.viewerAddress, escrow: page.escrow });
  }
  function pageModel() {
    const s = state();
    return { ...page, locale: s.locale, now: now(), role: page.escrow ? currentRole() : 'anonymous', available: panel.available };
  }

  async function loadPage({ keep = false } = {}) {
    const id = page.id;
    try {
      const escrow = await loadPublicEscrow(deps.publicClient(), id);
      if (page.id !== id) return;
      page.escrow = escrow;
      page.phase = escrow ? 'ready' : 'notfound';
      if (keep && page.error === UPDATE_ERROR) page.error = '';
    } catch {
      if (page.id !== id) return;
      if (keep && page.escrow) page.error = UPDATE_ERROR;
      else page.phase = 'error';
    }
    schedulePagePoll();
    deps.render();
  }

  // While the payer fills in a dispute or confirms the delivery the page neither polls nor re-renders by itself.
  const isGuardedPanel = () => page.panel === 'dispute' || page.panel === 'confirm';

  function schedulePagePoll() {
    clearTimer(pageTimer);
    pageTimer = null;
    const status = page.escrow ? effectiveEscrowStatus(page.escrow, now()) : '';
    if (state().route !== 'escrow' || !LIVE_STATUSES.includes(status) || page.busy || isGuardedPanel()) return;
    const id = page.id;
    pageTimer = setTimer(async () => {
      if (page.id !== id || state().route !== 'escrow' || page.busy || isGuardedPanel()) return;
      if (state().user && panel.available !== 'disabled') {
        try { await api.syncEscrow(await getToken(), id); } catch { /* the public read below still works */ }
      }
      await loadPage({ keep: true });
    }, PAGE_POLL_MS);
  }

  // Runs inside render(): must not call render() synchronously.
  function syncRoute() {
    const s = state();
    if (s.route !== 'escrow' || !s.escrowId) {
      // Also covers an invalid id on the escrow route: the previous page must stop polling.
      if (page.id) { clearTimer(pageTimer); pageTimer = null; page = freshPage(); }
    } else if (page.id !== s.escrowId) {
      clearTimer(pageTimer);
      page = freshPage(s.escrowId);
      if (!deps.publicClient()) page.phase = 'unconfigured';
      else void loadPage();
      if (s.user) void ensureAvailability();
    }
    const watchPanel = s.route === 'requests' && !s.demo && s.user && panel.available === 'enabled'
      && panel.list.some(x => LIVE_STATUSES.includes(x.status));
    if (!watchPanel) { clearTimer(panelTimer); panelTimer = null; }
    else if (panelTimer === null) {
      panelTimer = setTimer(() => { panelTimer = null; void refreshList({ sync: true }); }, PANEL_POLL_MS);
    }
  }

  function setStage(patch) { page.stage = { ...(page.stage || {}), ...patch }; deps.render(); }

  async function runPageAction(action, { reason = '', status } = {}) {
    const id = page.id;
    const outcome = await runEscrowAction({
      api, getToken, signXdr: deps.signXdr, escrowId: id, action, signer: page.viewerAddress, reason,
      status: status || page.escrow?.status || '',
      onStage: stage => { if (page.id === id) setStage({ action, stage }); },
    });
    return outcome;
  }

  async function guarded(task) {
    if (page.busy) return;
    const id = page.id;
    page.busy = true;
    page.error = '';
    page.notice = '';
    deps.render();
    try { await task(id); } catch (error) {
      if (page.id === id) page.error = failure(error).message;
    } finally {
      if (page.id === id) {
        page.busy = false;
        page.stage = null;
        await loadPage({ keep: true });
      }
    }
  }

  async function connect() {
    return guarded(async () => {
      page.viewerAddress = await deps.connectWallet();
    });
  }

  async function checkReadiness(address) {
    let snapshot = null;
    try { snapshot = await deps.fetchSnapshot(address); } catch (error) {
      if (!/no existe|no est/i.test(String(error?.message || ''))) throw error;
    }
    return payerReadiness({ snapshot, amount: page.escrow.amount, issuer: page.escrow.assetIssuer });
  }

  async function fund() {
    return guarded(async id => {
      page.readiness = null;
      page.viewerAddress = await deps.connectWallet();
      if (viewerRole({ loggedIn: true, isOwner: false, viewerAddress: page.viewerAddress, escrow: page.escrow }) !== 'payer') {
        throw new Error('Esta billetera no puede operar este cobro. Solo la billetera del pagador puede continuar.');
      }
      const readiness = await checkReadiness(page.viewerAddress);
      if (page.id !== id) return;
      if (readiness.state !== 'ok') { page.readiness = readiness; return; }
      const status = effectiveEscrowStatus(page.escrow, now());
      const outcome = await runFundFlow({
        status,
        onStep: ({ index, total, action }) => { page.stage = { action, index, total, stage: 'requesting' }; deps.render(); },
        run: (action, current) => runPageAction(action, { status: current }),
      });
      if (page.id === id) page.notice = outcome.settled ? 'Fondos depositados en la garantía. El comercio cobrará cuando confirmes la entrega.' : '';
    });
  }

  async function enableUsdc() {
    if (page.busy || page.trustlineBusy || !page.viewerAddress) return;
    const id = page.id;
    page.trustlineBusy = true;
    page.error = '';
    deps.render();
    try {
      await deps.enableUsdc({ source: page.viewerAddress });
      if (page.id !== id) return;
      page.readiness = await checkReadiness(page.viewerAddress);
      if (page.readiness.state === 'ok') { page.readiness = null; page.notice = 'USDC habilitado. Ya puedes fondear este cobro.'; }
    } catch (error) {
      if (page.id === id) page.error = failure(error).message;
    }
    if (page.id === id) { page.trustlineBusy = false; deps.render(); }
  }

  const confirmDelivery = () => guarded(async () => {
    const outcome = await runPageAction('approve_release');
    page.panel = null;
    page.notice = outcome.settled ? 'Entrega confirmada. Los fondos pasaron al comercio.' : 'Confirmación enviada. La red todavía la está procesando; actualiza en unos segundos.';
  });

  const dispute = reason => guarded(async () => {
    const clean = String(reason || '').trim().slice(0, MAX_DISPUTE_REASON);
    if (!clean) throw new Error('Escribe el motivo de la disputa.');
    const outcome = await runPageAction('dispute', { reason: clean });
    page.panel = null;
    page.disputeReason = '';
    page.notice = outcome.settled ? 'Disputa abierta. Los fondos quedaron congelados hasta que decida un árbitro.' : 'Disputa enviada. La red todavía la está procesando; actualiza en unos segundos.';
  });

  function login() {
    const loc = deps.getLocation?.() || globalThis.location;
    rememberReturnHash(loc.hash, deps.getStorage?.());
    loc.hash = '#/login';
  }

  // ---- events -------------------------------------------------------------
  function openPanel(name) {
    page.panel = name;
    clearTimer(pageTimer);
    pageTimer = null;
    deps.render();
  }

  /** Returns true when the action belongs to escrow (so app.js stops looking for a handler). */
  async function handleClick(action, button) {
    const id = button?.dataset?.id || '';
    switch (action) {
      case 'escrow-login': login(); return true;
      case 'escrow-reload':
        if (state().route === 'escrow') {
          page.error = '';
          if (!page.escrow) page.phase = 'loading';
          deps.render();
          if (state().user) { try { await api.syncEscrow(await getToken(), page.id); } catch { /* public read follows */ } }
          await loadPage({ keep: true });
        }
        return true;
      case 'escrow-connect': await connect(); return true;
      case 'escrow-fund': await fund(); return true;
      case 'escrow-enable-usdc': await enableUsdc(); return true;
      case 'escrow-confirm-open': openPanel('confirm'); return true;
      case 'escrow-dispute-open': openPanel('dispute'); return true;
      case 'escrow-panel-close': page.panel = null; schedulePagePoll(); deps.render(); return true;
      case 'escrow-confirm-yes': await confirmDelivery(); return true;
      case 'escrow-deliver': await deliver(id || page.id); return true;
      case 'escrow-copy': await deps.copy(link(id)); return true;
      case 'escrow-share': await share(id); return true;
      case 'escrow-cancel': await cancel(id); return true;
      case 'escrow-refresh': await refreshList({ sync: true }); return true;
      default: return false;
    }
  }

  /** `data` is the FormData of the submitted form. */
  async function handleSubmit(form, data) {
    if (form?.id !== 'escrow-dispute-form') return false;
    page.disputeReason = String(data?.get('reason') || '');
    await dispute(page.disputeReason);
    return true;
  }

  /** Called on every keystroke of the dispute textarea so a re-render never loses the text. */
  function setDisputeReason(value) {
    page.disputeReason = String(value ?? '').slice(0, MAX_DISPUTE_REASON);
  }

  function setKind(kind) {
    panel.kind = kind === 'escrow' && !lockedReason() ? 'escrow' : 'direct';
    const form = deps.queryForm?.();
    if (form) form.dataset.kind = panel.kind;
  }

  return {
    pageModel,
    pageHtml: () => (state().escrowId ? renderEscrowView(pageModel()) : renderEscrowView({ phase: 'invalid' })),
    panelHtml: () => escrowPanel({ ...panel, now: now(), locale: state().locale, demo: state().demo }),
    kindSwitchHtml: () => escrowKindSwitch({ kind: panel.kind, lockedReason: lockedReason() }),
    get kind() { return lockedReason() ? 'direct' : panel.kind; },
    get snapshot() { return { page, panel }; },
    syncRoute, loadMerchant, refreshList, create, setKind, setDisputeReason, handleClick, handleSubmit, loadPage,
    reset() {
      clearTimer(pageTimer); clearTimer(panelTimer); pageTimer = null; panelTimer = null;
      page = freshPage(); panel = freshPanel();
    },
  };
}
