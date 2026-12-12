import test from 'node:test';
import assert from 'node:assert/strict';
import { TRANSLATION_ENTRIES, i18n } from '../src/locale.js';
import { renderEscrowView, escrowPanel, escrowKindSwitch } from '../src/escrow-view.js';
import {
  ESCROW_STATUSES, STATUS_TAGS, normalizePublicEscrow, effectiveEscrowStatus, escrowTimeline, pageActions, panelActions,
} from '../src/escrow.js';
import { USDC_TESTNET_ISSUER } from '../src/utils.js';

const MERCHANT = `G${'A'.repeat(55)}`;
const PAYER = `G${'B'.repeat(55)}`;
const CONTRACT = `C${'D'.repeat(55)}`;
const ID = '3f2b8c1e-5d4a-4e7b-9a10-0c6d2e8f1a77';
const NOW = Date.parse('2026-12-10T12:00:00Z');
const FUTURE = '2099-01-01T00:00:00.000Z';
const PAST = '2020-01-01T00:00:00.000Z';
const KEYS = new Set(TRANSLATION_ENTRIES.map(([es]) => es));

const row = (over = {}) => ({
  business_name: 'Café Andino', amount: '25.5000000', asset_code: 'USDC', asset_issuer: USDC_TESTNET_ISSUER,
  concept: 'Pedido 42', status: 'draft', expires_at: FUTURE, merchant_address: MERCHANT, wallet_verified: true,
  contract_id: null, payer_address: null, network: 'testnet', ...over,
});
const escrowOf = over => normalizePublicEscrow(row(over));
const view = (over = {}, rowOver = {}) => renderEscrowView({ phase: 'ready', id: ID, escrow: escrowOf(rowOver), now: NOW, role: 'anonymous', ...over });

// Values that are data, not copy.
const DYNAMIC = new Set(['25,50', '25.50', 'USDC', '!', '&mdash;', '—']);
function visibleStrings(html) {
  const found = new Set();
  for (const match of html.matchAll(/>([^<>]+)</g)) found.add(match[1].trim());
  for (const match of html.matchAll(/\s(?:aria-label|placeholder|title|alt)="([^"]+)"/g)) found.add(match[1].trim());
  return [...found].filter(text => text && /\p{L}{2}/u.test(text) && !DYNAMIC.has(text)
    && !/\d{2}:\d{2}/.test(text) && !/^[\d.,]+ USDC$/.test(text) && !/^(Café Andino|Pedido 42|G[A-Z2-7]{3,}|C[A-Z2-7]{3,}|G.{7}…G?.{5})/u.test(text) && !/^[A-Z0-9]{8}….{6}$/.test(text));
}
const untranslated = html => visibleStrings(html).filter(text => !KEYS.has(text) && i18n(text, 'en') === text);

const STATUSES = [...ESCROW_STATUSES];
const ROLES = ['anonymous', 'merchant', 'payer', 'unknown', 'other', 'checking'];

test('every visible text of the public page has translations in every status and role', () => {
  const problems = [];
  for (const status of STATUSES) {
    for (const role of ROLES) {
      const html = view({ role }, { status, contract_id: CONTRACT, payer_address: PAYER });
      for (const text of untranslated(html)) problems.push(`${status}/${role}: ${text}`);
    }
  }
  assert.deepEqual([...new Set(problems)], []);
});

test('every visible text of the page transient states has translations', () => {
  const html = [
    view({ role: 'payer', panel: 'confirm' }, { status: 'funded', contract_id: CONTRACT, payer_address: PAYER }),
    view({ role: 'payer', panel: 'dispute', disputeReason: 'nada' }, { status: 'funded', contract_id: CONTRACT, payer_address: PAYER }),
    view({ role: 'payer', busy: true, stage: { action: 'deploy', index: 1, total: 2, stage: 'signing' } }),
    view({ role: 'payer', busy: true, stage: { action: 'approve_release', index: 1, total: 1, stage: 'confirming' } }, { status: 'funded', payer_address: PAYER, contract_id: CONTRACT }),
    view({ role: 'payer', readiness: { state: 'no_trustline' }, trustlineBusy: true }),
    view({ role: 'payer', readiness: { state: 'no_account' } }),
    view({ role: 'payer', readiness: { state: 'low_balance' } }),
    view({ role: 'payer', error: 'Algo falló', notice: 'Hecho' }),
    view({ role: 'payer', available: 'disabled' }),
    view({}, { wallet_verified: false }),
    renderEscrowView({ phase: 'invalid' }), renderEscrowView({ phase: 'unconfigured' }), renderEscrowView({ phase: 'loading' }),
    renderEscrowView({ phase: 'error' }), renderEscrowView({ phase: 'notfound' }),
  ].join('\n');
  assert.deepEqual(untranslated(html).filter(t => !['Algo falló', 'Hecho', 'nada'].includes(t)), []);
});

test('every visible text of the merchant panel and the create switch has translations', () => {
  const list = STATUSES.map((status, i) => ({
    id: `00000000-0000-4000-8000-00000000000${i}`, address: MERCHANT, amount: '5', assetCode: 'USDC', concept: i % 2 ? 'Pedido' : '',
    status, contractId: '', payerAddress: '', expiresAt: i === 0 ? PAST : FUTURE, createdAt: '2026-12-09T10:00:00Z',
  }));
  const html = [
    escrowPanel({ list, available: 'enabled', now: NOW, locale: 'es' }),
    escrowPanel({ list: [], available: 'enabled', now: NOW, locale: 'es' }),
    escrowPanel({ list, available: 'disabled', now: NOW, locale: 'es' }),
    escrowPanel({ list, available: 'error', now: NOW, locale: 'es' }),
    escrowPanel({ list, demo: true, now: NOW, locale: 'es' }),
    escrowPanel({ list, available: 'enabled', loading: true, refreshing: true, busyId: list[2].id, now: NOW, locale: 'es' }),
    escrowKindSwitch({ kind: 'escrow' }), escrowKindSwitch({ lockedReason: 'No disponible por ahora.' }),
    escrowKindSwitch({ lockedReason: 'No disponible en el modo explorar: necesita una cuenta.' }),
  ].join('\n');
  assert.deepEqual(untranslated(html).filter(t => !/^\d+$/.test(t) && t !== 'Pedido'), []);
});

test('status labels and timeline labels are translated keys', () => {
  const labels = [
    ...Object.values(STATUS_TAGS).map(([, label]) => label),
    ...STATUSES.concat('expired').flatMap(status => escrowTimeline(status).map(step => step.label)),
  ];
  for (const label of labels) assert.ok(KEYS.has(label), `missing key: ${label}`);
});

// ---- behavior of the pure helpers used by the view ----

test('draft escrows past expires_at are shown as expired, never other statuses', () => {
  assert.equal(effectiveEscrowStatus({ status: 'draft', expiresAt: PAST }, NOW), 'expired');
  assert.equal(effectiveEscrowStatus({ status: 'draft', expiresAt: FUTURE }, NOW), 'draft');
  assert.equal(effectiveEscrowStatus({ status: 'funded', expiresAt: PAST }, NOW), 'funded');
});

test('timeline marks progress for the happy path, disputes and dead ends', () => {
  const states = status => escrowTimeline(status).map(step => `${step.key}:${step.state}`).join(' ');
  assert.equal(states('funded'), 'draft:done awaiting_funding:done funded:current delivered:todo released:todo');
  assert.equal(states('released'), 'draft:done awaiting_funding:done funded:done delivered:done released:done');
  assert.equal(states('disputed'), 'draft:done awaiting_funding:done funded:done disputed:current resolved:todo');
  assert.equal(states('resolved'), 'draft:done awaiting_funding:done funded:done disputed:done resolved:done');
  assert.equal(states('cancelled'), 'draft:done cancelled:alert');
  assert.equal(states('expired'), 'draft:done expired:alert');
  assert.equal(states('tampered'), 'tampered:alert');
});

test('page actions follow role and status and never offer what the role cannot do', () => {
  assert.deepEqual(pageActions('draft', 'anonymous'), ['login']);
  assert.deepEqual(pageActions('released', 'anonymous'), []);
  assert.deepEqual(pageActions('draft', 'payer'), ['fund']);
  assert.deepEqual(pageActions('awaiting_funding', 'payer'), ['fund']);
  assert.deepEqual(pageActions('funded', 'payer'), ['confirm', 'dispute']);
  assert.deepEqual(pageActions('delivered', 'payer'), ['confirm', 'dispute']);
  for (const status of ['disputed', 'resolved', 'released', 'cancelled', 'expired', 'tampered']) {
    for (const role of ROLES) assert.deepEqual(pageActions(status, role), [], `${status}/${role}`);
  }
  assert.deepEqual(pageActions('funded', 'merchant'), ['deliver']);
  assert.deepEqual(pageActions('draft', 'merchant'), []);
  assert.deepEqual(pageActions('funded', 'other'), []);
  assert.deepEqual(pageActions('funded', 'checking'), []);
  assert.deepEqual(pageActions('funded', 'unknown'), ['connect']);
  assert.deepEqual(pageActions('draft', 'unknown'), []);
});

test('panel actions: only drafts can be cancelled and only funded escrows can be marked delivered', () => {
  assert.ok(panelActions('draft').includes('cancel'));
  assert.ok(panelActions('expired').includes('cancel'));
  assert.ok(!panelActions('funded').includes('cancel'));
  assert.ok(panelActions('funded').includes('deliver'));
  assert.ok(!panelActions('delivered').includes('deliver'));
  assert.deepEqual(panelActions('cancelled'), ['open']);
  assert.deepEqual(panelActions('tampered'), ['open']);
});

// ---- what the page renders per status and role ----

const has = (html, selector) => html.includes(selector);

test('anonymous visitors get a login button and no signing buttons', () => {
  const html = view({ role: 'anonymous' });
  assert.ok(has(html, 'data-action="escrow-login"'));
  for (const forbidden of ['escrow-fund', 'escrow-confirm-open', 'escrow-dispute-open', 'escrow-deliver', 'escrow-connect']) assert.ok(!has(html, forbidden), forbidden);
});

test('a payer sees Fondear on a draft and Confirmar/Disputar once funded, nothing else', () => {
  const draft = view({ role: 'payer' });
  assert.ok(has(draft, 'data-action="escrow-fund"'));
  assert.ok(!has(draft, 'escrow-confirm-open') && !has(draft, 'escrow-login'));
  const funded = view({ role: 'payer' }, { status: 'funded', contract_id: CONTRACT, payer_address: PAYER });
  assert.ok(has(funded, 'escrow-confirm-open') && has(funded, 'escrow-dispute-open'));
  assert.ok(!has(funded, 'escrow-fund"'));
});

test('confirm and dispute open their own guarded panels', () => {
  const funded = { status: 'funded', contract_id: CONTRACT, payer_address: PAYER };
  const confirm = view({ role: 'payer', panel: 'confirm' }, funded);
  assert.match(confirm, /data-action="escrow-confirm-yes"/);
  assert.match(confirm, /no se pueden recuperar/);
  assert.ok(!has(confirm, 'escrow-confirm-open'));
  const dispute = view({ role: 'payer', panel: 'dispute', disputeReason: 'No llegó' }, funded);
  assert.match(dispute, /<form class="escrow-panel-box" id="escrow-dispute-form"/);
  assert.match(dispute, /<textarea[^>]*maxlength="500"[^>]*required/);
  assert.match(dispute, />No llegó<\/textarea>/);
  // A panel is only rendered when the role may use it.
  assert.ok(!has(view({ role: 'anonymous', panel: 'confirm' }, funded), 'escrow-confirm-yes'));
  assert.ok(!has(view({ role: 'other', panel: 'dispute' }, funded), 'escrow-dispute-form'));
});

test('the merchant sees a note and a deliver button only while funded', () => {
  const funded = view({ role: 'merchant' }, { status: 'funded', contract_id: CONTRACT, payer_address: PAYER });
  assert.match(funded, /Eres el comercio de este cobro/);
  assert.ok(has(funded, 'data-action="escrow-deliver"'));
  assert.ok(!has(view({ role: 'merchant' }, { status: 'draft' }), 'escrow-deliver'));
});

test('terminal and blocked statuses show a clear message and no actions', () => {
  const cases = {
    cancelled: /canceló este cobro/, expired: /venció/, disputed: /disputa abierta/, tampered: /cambios inesperados/,
    released: /pasaron al comercio/, resolved: /resolvió la disputa/,
  };
  for (const [status, pattern] of Object.entries(cases)) {
    const rowOver = status === 'expired' ? { status: 'draft', expires_at: PAST } : { status, contract_id: CONTRACT, payer_address: PAYER };
    const html = view({ role: 'payer' }, rowOver);
    assert.match(html, pattern, status);
    for (const action of ['escrow-fund', 'escrow-confirm-open', 'escrow-dispute-open', 'escrow-login']) assert.ok(!has(html, action), `${status}: ${action}`);
  }
  assert.match(view({ role: 'payer' }, { status: 'tampered', contract_id: CONTRACT }), /role="alert"/);
});

test('when escrow is disabled on the server the page explains it and offers no actions', () => {
  const html = view({ role: 'payer', available: 'disabled' });
  assert.match(html, /no está disponible por ahora/);
  assert.ok(!has(html, 'escrow-fund') && !has(html, 'escrow-login'));
  assert.match(html, /Actualizar estado/);
});

test('a wallet that is not the fixed payer gets an explanation, not buttons', () => {
  const html = view({ role: 'other' }, { status: 'awaiting_funding', contract_id: CONTRACT, payer_address: PAYER });
  assert.match(html, /Solo la billetera del pagador puede continuar/);
  assert.ok(!has(html, 'escrow-fund'));
});

test('the readiness block offers Habilitar USDC instead of Fondear when the trustline is missing', () => {
  const html = view({ role: 'payer', readiness: { state: 'no_trustline' } });
  assert.ok(has(html, 'data-action="escrow-enable-usdc"') && !has(html, 'data-action="escrow-fund"'));
  const poor = view({ role: 'payer', readiness: { state: 'low_balance' } });
  assert.match(poor, /faucet\.circle\.com/);
  assert.ok(has(poor, 'data-action="escrow-fund"'));
});

test('the progress block shows the step counter only for the two-signature flow', () => {
  const two = view({ role: 'payer', busy: true, stage: { action: 'fund', index: 2, total: 2, stage: 'signing' } });
  assert.match(two, /<strong>Paso 2 de 2<\/strong>/);
  assert.match(two, /role="status" aria-live="polite"/);
  const one = view({ role: 'payer', busy: true, stage: { action: 'approve_release', index: 1, total: 1, stage: 'signing' } }, { status: 'funded', payer_address: PAYER, contract_id: CONTRACT });
  assert.ok(!has(one, 'Paso 1 de 1'));
  // buttons are disabled while busy
  assert.match(two, /data-action="escrow-fund" disabled/);
});

test('the page does not say memo, XDR or Soroban to the payer', () => {
  const html = view({ role: 'payer', panel: 'dispute' }, { status: 'funded', payer_address: PAYER, contract_id: CONTRACT });
  assert.doesNotMatch(html.replace(/<[^>]*>/g, ' '), /memo|xdr|soroban/i);
});

// ---- escaping ----

test('every dynamic value from the RPC is escaped', () => {
  const evil = '<img src=x onerror=alert(1)>"\'&';
  const html = view({ role: 'payer', error: evil, notice: evil, disputeReason: evil, panel: 'dispute' }, {
    business_name: evil, concept: evil, status: 'funded', contract_id: CONTRACT, payer_address: PAYER,
  });
  assert.ok(!html.includes('<img'));
  assert.ok(html.includes('&lt;img src=x onerror=alert(1)&gt;&quot;&#39;&amp;'));
  const panel = escrowPanel({
    list: [{ id: ID, address: MERCHANT, amount: '5', assetCode: 'USDC', concept: evil, status: 'draft', expiresAt: FUTURE, createdAt: '2026-12-09T10:00:00Z' }],
    available: 'enabled', now: NOW, locale: 'es',
  });
  assert.ok(!panel.includes('<img'));
  assert.ok(panel.includes('&lt;img'));
});

test('normalizePublicEscrow only accepts USDC Testnet rows with a known status', () => {
  assert.equal(escrowOf({ asset_code: 'XLM', asset_issuer: '' }), null);
  assert.equal(escrowOf({ asset_issuer: PAYER }), null);
  assert.equal(escrowOf({ network: 'public' }), null);
  assert.equal(escrowOf({ status: 'hacked' }), null);
  assert.equal(escrowOf({ merchant_address: 'nope' }), null);
  assert.equal(escrowOf({ amount: '0' }), null);
  assert.equal(normalizePublicEscrow(null), null);
  const ok = escrowOf({ contract_id: 'not-a-contract', payer_address: 'nope', amount: '25.5000000' });
  assert.equal(ok.amount, '25.5');
  assert.equal(ok.contractId, '');
  assert.equal(ok.payerAddress, '');
  assert.equal(ok.walletVerified, true);
});
