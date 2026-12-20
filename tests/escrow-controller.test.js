import test from 'node:test';
import assert from 'node:assert/strict';
import { createEscrowController } from '../src/escrow-controller.js';
import { USDC_TESTNET_ISSUER } from '../src/utils.js';

const MERCHANT = `G${'A'.repeat(55)}`;
const PAYER = `G${'B'.repeat(55)}`;
const STRANGER = `G${'C'.repeat(55)}`;
const CONTRACT = `C${'D'.repeat(55)}`;
const ID = '3f2b8c1e-5d4a-4e7b-9a10-0c6d2e8f1a77';
const INTENT = '55555555-5555-4555-8555-555555555555';
const HASH = 'a'.repeat(64);
const USER = { id: 'user-1' };

const rpcRow = (over = {}) => ({
  business_name: 'Café Andino', amount: '5.0000000', asset_code: 'USDC', asset_issuer: USDC_TESTNET_ISSUER, concept: 'Pedido',
  status: 'draft', expires_at: '2099-01-01T00:00:00Z', merchant_address: MERCHANT, wallet_verified: true,
  contract_id: null, payer_address: null, network: 'testnet', ...over,
});
const usdc = amount => ({ balances: [{ code: 'USDC', issuer: USDC_TESTNET_ISSUER, amount }] });

// Server simulation: each submitted action moves the escrow like the real backend would after syncing the chain.
function harness({ state = {}, row = {}, snapshot = usdc('50'), ownerList = [], wallet = PAYER, failRequest } = {}) {
  const server = rpcRow(row);
  const log = [];
  const notes = [];
  const clipboard = [];
  let renders = 0;
  const st = { user: USER, demo: false, locale: 'es', route: 'escrow', escrowId: ID, account: MERCHANT, walletVerified: true, ...state };
  const loc = { origin: 'https://aynqora.test', pathname: '/', hash: `#/escrow/${ID}` };
  const store = new Map();
  const timers = [];
  const database = {
    getEscrowRequests: async () => ownerList,
    createEscrowRequest: async (userId, body) => { log.push(['create', userId, body]); return { id: body.id, address: body.address, amount: body.amount, assetCode: 'USDC', concept: body.concept, status: 'draft', contractId: '', payerAddress: '', expiresAt: '2099-01-01T00:00:00Z', createdAt: '2026-12-10T10:00:00Z' }; },
    cancelEscrowRequest: async id => { log.push(['cancel', id]); return true; },
    requestEscrowAction: async (token, body) => {
      log.push(['request', body.action, body.signer, body.reason]);
      if (failRequest) throw failRequest;
      return { intentId: INTENT, unsignedXdr: `xdr-${body.action}`, txHash: HASH };
    },
    submitEscrowIntent: async (token, body) => {
      const action = body.signedXdr.replace('signed-', '');
      log.push(['submit', action]);
      const next = { deploy: { status: 'awaiting_funding', payer_address: wallet, contract_id: CONTRACT }, fund: { status: 'funded' }, approve_release: { status: 'released' }, dispute: { status: 'disputed' }, deliver: { status: 'delivered' } }[action];
      Object.assign(server, next);
      return { status: 'submitted', txHash: HASH, escrowStatus: server.status };
    },
    syncEscrow: async (token, id) => { log.push(['sync', id]); return { escrowId: id, status: server.status }; },
  };
  const controller = createEscrowController({
    database, getToken: async () => 'tok', getState: () => st, render: () => { renders += 1; },
    notify: message => notes.push(message), copy: async value => { clipboard.push(value); }, confirm: () => st.confirmAnswer !== false,
    publicClient: () => ({ rpc: async () => ({ data: [server], error: null }) }),
    connectWallet: async () => wallet, signXdr: async ({ xdr, expectedHash, signer }) => { log.push(['sign', xdr, expectedHash, signer]); return xdr.replace('xdr-', 'signed-'); },
    enableUsdc: async params => { log.push(['enableUsdc', params.source]); snapshot = usdc('50'); },
    fetchSnapshot: async () => { if (snapshot === null) throw new Error('La cuenta no existe o aún no está activada en Stellar Testnet.'); return snapshot; },
    getLocation: () => loc, getStorage: () => ({ getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: k => store.delete(k) }),
    newId: () => ID, now: () => Date.parse('2026-12-10T12:00:00Z'), setTimer: (fn, ms) => { const entry = { fn, ms, live: true }; timers.push(entry); return entry; }, clearTimer: entry => { if (entry) entry.live = false; },
    queryForm: () => null, share: null,
  });
  return {
    controller, server, log, notes, clipboard, st, loc, store, database, timers,
    livePollTimers: () => timers.filter(t => t.live && t.ms === 15000),
    get renders() { return renders; },
    setSnapshot(value) { snapshot = value; },
    async open() { controller.syncRoute(); await new Promise(resolve => setImmediate(resolve)); await controller.loadMerchant(); },
    click: (action, dataset = {}) => controller.handleClick(action, { dataset }),
    html: () => controller.pageHtml(),
    page: () => controller.snapshot.page,
  };
}
const kinds = h => h.log.map(entry => entry.slice(0, 2).join(':'));

test('a payer funds in two signatures: deploy then fund, each signed with the announced hash', async () => {
  const h = harness();
  await h.open();
  assert.equal(h.page().phase, 'ready');
  assert.match(h.html(), /data-action="escrow-fund"/);
  await h.click('escrow-fund');
  assert.deepEqual(kinds(h).filter(k => !k.startsWith('sync')), ['request:deploy', 'sign:xdr-deploy', 'submit:deploy', 'request:fund', 'sign:xdr-fund', 'submit:fund']);
  assert.deepEqual(h.log.find(e => e[0] === 'sign'), ['sign', 'xdr-deploy', HASH, PAYER]);
  assert.equal(h.page().escrow.status, 'funded');
  assert.equal(h.page().busy, false);
  assert.equal(h.page().stage, null);
  assert.match(h.page().notice, /Fondos depositados/);
  assert.equal(h.page().error, '');
  assert.match(h.html(), /data-action="escrow-confirm-open"/);
});

test('funding resumes at the second signature when the escrow is already deployed', async () => {
  const h = harness({ row: { status: 'awaiting_funding', contract_id: CONTRACT, payer_address: PAYER } });
  await h.open();
  await h.click('escrow-fund');
  assert.deepEqual(kinds(h).filter(k => k.startsWith('request')), ['request:fund']);
  assert.equal(h.page().escrow.status, 'funded');
});

test('without a USDC line of trust nothing is requested and Habilitar USDC is offered', async () => {
  const h = harness({ snapshot: { balances: [] } });
  await h.open();
  await h.click('escrow-fund');
  assert.equal(h.log.filter(e => e[0] === 'request').length, 0);
  assert.equal(h.page().readiness.state, 'no_trustline');
  assert.match(h.html(), /data-action="escrow-enable-usdc"/);
  await h.click('escrow-enable-usdc');
  assert.deepEqual(h.log.find(e => e[0] === 'enableUsdc'), ['enableUsdc', PAYER]);
  assert.equal(h.page().readiness, null);
  assert.match(h.page().notice, /USDC habilitado/);
  assert.match(h.html(), /data-action="escrow-fund"/);
});

test('an inactive account and a low balance stop the flow with an explanation', async () => {
  const inactive = harness({ snapshot: null });
  await inactive.open();
  await inactive.click('escrow-fund');
  assert.equal(inactive.page().readiness.state, 'no_account');
  assert.equal(inactive.log.filter(e => e[0] === 'request').length, 0);
  const poor = harness({ snapshot: usdc('1') });
  await poor.open();
  await poor.click('escrow-fund');
  assert.equal(poor.page().readiness.state, 'low_balance');
  assert.match(poor.html(), /faucet\.circle\.com/);
});

test('the merchant wallet cannot be used to pay its own escrow', async () => {
  const h = harness({ wallet: MERCHANT });
  await h.open();
  await h.click('escrow-fund');
  assert.equal(h.log.filter(e => e[0] === 'request').length, 0);
  assert.match(h.page().error, /no puede operar este cobro/);
});

test('with a fixed payer the page asks to connect a wallet before showing any action', async () => {
  const h = harness({ row: { status: 'funded', contract_id: CONTRACT, payer_address: PAYER } });
  await h.open();
  let html = h.html();
  assert.match(html, /data-action="escrow-connect"/);
  assert.ok(!html.includes('escrow-confirm-open'));
  await h.click('escrow-connect');
  html = h.html();
  assert.ok(html.includes('escrow-confirm-open') && html.includes('escrow-dispute-open'));
  assert.ok(!html.includes('escrow-connect'));
});

test('another wallet connecting on a fixed-payer escrow sees no actions', async () => {
  const h = harness({ row: { status: 'funded', contract_id: CONTRACT, payer_address: PAYER }, wallet: STRANGER });
  await h.open();
  await h.click('escrow-connect');
  const html = h.html();
  assert.match(html, /Solo la billetera del pagador puede continuar/);
  assert.ok(!html.includes('escrow-confirm-open') && !html.includes('escrow-dispute-open'));
});

test('confirming the delivery needs the guarded confirmation and then one signature', async () => {
  const h = harness({ row: { status: 'funded', contract_id: CONTRACT, payer_address: PAYER } });
  await h.open();
  await h.click('escrow-connect');
  await h.click('escrow-confirm-open');
  assert.match(h.html(), /escrow-confirm-yes/);
  assert.equal(h.log.filter(e => e[0] === 'request').length, 0);
  await h.click('escrow-confirm-yes');
  assert.deepEqual(kinds(h).filter(k => k.startsWith('request') || k.startsWith('submit')), ['request:approve_release', 'submit:approve_release']);
  assert.equal(h.page().escrow.status, 'released');
  assert.equal(h.page().panel, null);
  assert.ok(!h.html().includes('escrow-confirm-open'));
});

test('a dispute requires a reason and sends it with the request', async () => {
  const h = harness({ row: { status: 'funded', contract_id: CONTRACT, payer_address: PAYER } });
  await h.open();
  await h.click('escrow-connect');
  await h.click('escrow-dispute-open');
  const form = { id: 'escrow-dispute-form' };
  await h.controller.handleSubmit(form, new Map([['reason', '   ']]));
  assert.equal(h.log.filter(e => e[0] === 'request').length, 0);
  assert.match(h.page().error, /motivo de la disputa/);
  await h.controller.handleSubmit(form, new Map([['reason', 'El pedido no llegó']]));
  assert.deepEqual(h.log.find(e => e[0] === 'request'), ['request', 'dispute', PAYER, 'El pedido no llegó']);
  assert.equal(h.page().escrow.status, 'disputed');
  assert.match(h.html(), /disputa abierta/i);
  assert.ok(!h.html().includes('escrow-dispute-open'));
});

test('a server failure while preparing the action is shown clearly and nothing is signed', async () => {
  const h = harness({ failRequest: Object.assign(new Error('off'), { status: 503, code: 'escrow_disabled' }) });
  await h.open();
  await h.click('escrow-fund');
  assert.equal(h.log.filter(e => e[0] === 'sign').length, 0);
  assert.match(h.page().error, /no está disponible/);
  assert.match(h.html(), /role="alert"/);
  assert.equal(h.page().busy, false);
});

test('anonymous visitors only get a login button, and login remembers the same escrow URL', async () => {
  const h = harness({ state: { user: null } });
  await h.open();
  assert.match(h.html(), /data-action="escrow-login"/);
  assert.ok(!h.html().includes('escrow-fund'));
  await h.click('escrow-login');
  assert.equal(h.loc.hash, '#/login');
  assert.match(h.store.get('aynqora_return_hash'), new RegExp(ID));
});

test('the owner of the escrow is the merchant: no payer actions, deliver when funded', async () => {
  const owned = { id: ID, address: MERCHANT, status: 'funded' };
  const h = harness({ row: { status: 'funded', contract_id: CONTRACT, payer_address: PAYER }, ownerList: [owned], wallet: MERCHANT });
  await h.open();
  const html = h.html();
  assert.match(html, /Eres el comercio de este cobro/);
  assert.ok(html.includes('escrow-deliver'));
  assert.ok(!html.includes('escrow-fund') && !html.includes('escrow-confirm-open') && !html.includes('escrow-dispute-open'));
  await h.click('escrow-deliver', { id: ID });
  assert.deepEqual(h.log.find(e => e[0] === 'request'), ['request', 'deliver', MERCHANT, undefined]);
  assert.equal(h.server.status, 'delivered');
  assert.ok(h.notes.some(n => /Entrega marcada/.test(n)));
});

test('until the merchant list is loaded a signed-in visitor gets no actions (no flash of payer buttons)', async () => {
  const h = harness();
  h.controller.syncRoute();
  await new Promise(resolve => setImmediate(resolve));
  const html = h.html();
  assert.ok(!html.includes('escrow-fund') && !html.includes('escrow-login'));
});

test('escrow disabled on the server: the probe locks the option and the page offers no actions', async () => {
  const h = harness({ state: { route: 'requests', escrowId: '' } });
  h.database.syncEscrow = async () => { throw Object.assign(new Error('off'), { status: 503, code: 'escrow_disabled' }); };
  await h.controller.loadMerchant();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(h.controller.kind, 'direct');
  assert.match(h.controller.kindSwitchHtml(), /disabled/);
  assert.match(h.controller.kindSwitchHtml(), /No disponible por ahora/);
  h.controller.setKind('escrow');
  assert.equal(h.controller.kind, 'direct');
  assert.match(h.controller.panelHtml(), /no está disponible por ahora/);
  assert.equal(await h.controller.create({ address: MERCHANT, amount: '5', concept: '' }), false);
  assert.equal(h.log.filter(e => e[0] === 'create').length, 0);
});

test('escrow tables missing (migration not applied) degrade to a message without breaking the panel', async () => {
  const h = harness({ state: { route: 'requests', escrowId: '' } });
  h.database.getEscrowRequests = async () => { throw new Error('relation does not exist'); };
  await h.controller.loadMerchant();
  assert.match(h.controller.panelHtml(), /No se pudieron cargar/);
  assert.equal(h.controller.kind, 'direct');
});

test('creating an escrow validates wallet, amount and limits and stores only a draft request', async () => {
  const h = harness({ state: { route: 'requests', escrowId: '' } });
  await h.open();
  assert.equal(await h.controller.create({ address: MERCHANT, amount: 'abc', concept: '' }), false);
  assert.equal(await h.controller.create({ address: MERCHANT, amount: '1000000.1', concept: '' }), false);
  assert.equal(await h.controller.create({ address: 'nope', amount: '5', concept: '' }), false);
  h.st.walletVerified = false;
  assert.equal(await h.controller.create({ address: MERCHANT, amount: '5', concept: '' }), false);
  h.st.walletVerified = true;
  assert.equal(h.log.filter(e => e[0] === 'create').length, 0);
  assert.equal(await h.controller.create({ address: MERCHANT, amount: '5.50', concept: `  ${'x'.repeat(120)}  ` }), true);
  const [, userId, body] = h.log.find(e => e[0] === 'create');
  assert.equal(userId, USER.id);
  assert.deepEqual(body, { id: ID, address: MERCHANT, amount: '5.50', concept: 'x'.repeat(90) });
  assert.match(h.controller.panelHtml(), /5,50 USDC/);
  assert.ok(h.notes.some(n => /Cobro con garantía creado/.test(n)));
});

test('Business may create escrow with independently verified merchant wallet', async () => {
  const h = harness({ state: { route: 'business', escrowId: '', walletVerified: false } });
  await h.open();
  assert.equal(await h.controller.create({ address: MERCHANT, amount: '1', concept: 'Pedido', verified: false }), false);
  assert.equal(h.log.filter(e => e[0] === 'create').length, 0);
  assert.equal(await h.controller.create({ address: MERCHANT, amount: '1', concept: 'Pedido', verified: true }), true);
  assert.equal(h.log.filter(e => e[0] === 'create').length, 1);
  assert.equal(h.st.walletVerified, false, 'the personal wallet must remain unaffected');
});

test('explore mode cannot create escrows', async () => {
  const h = harness({ state: { route: 'requests', escrowId: '', demo: true, user: null } });
  assert.equal(await h.controller.create({ address: MERCHANT, amount: '5', concept: '' }), false);
  assert.match(h.controller.kindSwitchHtml(), /modo explorar/);
  assert.match(h.controller.panelHtml(), /necesita una cuenta/);
});

test('cancelling asks for confirmation and only drafts of the list can be cancelled', async () => {
  const draft = { id: ID, address: MERCHANT, amount: '5', assetCode: 'USDC', status: 'draft', concept: '', expiresAt: '2099-01-01T00:00:00Z', createdAt: '2026-12-10T10:00:00Z' };
  const h = harness({ state: { route: 'requests', escrowId: '' }, ownerList: [draft] });
  await h.open();
  h.st.confirmAnswer = false;
  await h.click('escrow-cancel', { id: ID });
  assert.equal(h.log.filter(e => e[0] === 'cancel').length, 0);
  h.st.confirmAnswer = true;
  await h.click('escrow-cancel', { id: ID });
  assert.deepEqual(h.log.filter(e => e[0] === 'cancel'), [['cancel', ID]]);
  await h.click('escrow-cancel', { id: STRANGER });
  assert.equal(h.log.filter(e => e[0] === 'cancel').length, 1);
});

test('copying and sharing the public link use the escrow URL', async () => {
  const h = harness({ state: { route: 'requests', escrowId: '' } });
  await h.click('escrow-copy', { id: ID });
  await h.click('escrow-share', { id: ID });
  assert.deepEqual(h.clipboard, [`https://aynqora.test/#/escrow/${ID}`, `https://aynqora.test/#/escrow/${ID}`]);
});

test('actions that are not escrow actions are not handled', async () => {
  const h = harness();
  assert.equal(await h.click('escrow-unknown'), false);
  assert.equal(await h.click('pay-wallet'), false);
});

test('the page loads the public escrow, and an empty id renders the invalid-link message', async () => {
  const missing = harness();
  missing.controller.syncRoute();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(missing.page().phase, 'ready');
  const invalid = harness({ state: { escrowId: '' } });
  assert.match(invalid.html(), /El enlace no es válido/);
});

test('typing a dispute reason is kept in the page state on every keystroke and rendered back', async () => {
  const h = harness({ row: { status: 'funded', contract_id: CONTRACT, payer_address: PAYER } });
  await h.open();
  await h.click('escrow-connect');
  await h.click('escrow-dispute-open');
  h.controller.setDisputeReason('El pedido no lle');
  h.controller.setDisputeReason('El pedido no llegó a tiempo');
  assert.equal(h.page().disputeReason, 'El pedido no llegó a tiempo');
  assert.match(h.html(), /<textarea[^>]*>El pedido no llegó a tiempo<\/textarea>/);
  h.controller.setDisputeReason('x'.repeat(900));
  assert.equal(h.page().disputeReason.length, 500);
});

test('the page poll does not run or re-render while the dispute or confirm panel is open', async () => {
  const h = harness({ row: { status: 'funded', contract_id: CONTRACT, payer_address: PAYER } });
  await h.open();
  await h.click('escrow-connect');
  assert.equal(h.livePollTimers().length, 1, 'polls on the plain page');

  await h.click('escrow-dispute-open');
  assert.equal(h.livePollTimers().length, 0, 'opening the panel cancels the pending poll');
  const stale = h.timers.find(t => t.ms === 15000);
  const syncsBefore = h.log.filter(e => e[0] === 'sync').length;
  const rendersBefore = h.renders;
  await stale.fn();
  assert.equal(h.log.filter(e => e[0] === 'sync').length, syncsBefore, 'a stale timer does not sync');
  assert.equal(h.renders, rendersBefore, 'a stale timer does not re-render');

  await h.controller.loadPage({ keep: true });
  assert.equal(h.livePollTimers().length, 0, 'a manual reload does not restart polling under the panel');

  await h.click('escrow-panel-close');
  assert.equal(h.livePollTimers().length, 1, 'closing the panel resumes polling');
  await h.click('escrow-confirm-open');
  assert.equal(h.livePollTimers().length, 0);
});

test('moving to an escrow route with an invalid id stops the previous page poll and clears its state', async () => {
  const h = harness({ row: { status: 'funded', contract_id: CONTRACT, payer_address: PAYER } });
  await h.open();
  assert.equal(h.livePollTimers().length, 1);
  h.st.escrowId = '';
  h.controller.syncRoute();
  assert.equal(h.livePollTimers().length, 0);
  assert.equal(h.page().id, '');
  assert.equal(h.page().escrow, null);
});

test('cancelling a draft while the session ends does not crash nor refill the panel of another session', async () => {
  const owned = { id: ID, address: MERCHANT, status: 'draft' };
  const h = harness({ state: { route: 'requests', escrowId: '' }, ownerList: [owned] });
  await h.open();
  assert.equal(h.controller.snapshot.panel.list.length, 1);
  h.database.cancelEscrowRequest = async id => { h.log.push(['cancel', id]); h.st.user = null; h.controller.reset(); return true; };
  h.database.getEscrowRequests = async () => [owned];
  await h.click('escrow-cancel', { id: ID });
  assert.deepEqual(h.controller.snapshot.panel.list, [], 'the fresh panel stays empty');
  assert.ok(!h.notes.some(n => /Cannot read|undefined|No se pudo cancelar/.test(n)), `no error toast: ${h.notes}`);
});

test('cancel without a session does nothing', async () => {
  const h = harness({ state: { route: 'requests', escrowId: '', user: null } });
  await h.click('escrow-cancel', { id: ID });
  assert.equal(h.log.filter(e => e[0] === 'cancel').length, 0);
});
