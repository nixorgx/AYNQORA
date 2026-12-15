import test from 'node:test';
import assert from 'node:assert/strict';
import { PASS_PHRASE } from '../src/utils.js';
import {
  walletConnectProjectId, loadWalletKit, resetWalletKitForTests, createKitWalletApi, createXBullModule,
  getActiveWalletApi, setActiveWalletApi, WALLET_KIT_URLS, KIT_UNAVAILABLE,
} from '../src/wallet-kit.js';
import { connectTestnetWallet, connectTestnetWalletWithSelector, sendTestnetPayment } from '../src/wallet.js';

const A = 'G' + 'A'.repeat(55), B = 'G' + 'B'.repeat(55);
const PROJECT_ID = '0123456789abcdef0123456789abcdef';

function fakeKit(over = {}) {
  const calls = { sign: [], init: [], disconnects: 0 };
  const kit = {
    init: params => calls.init.push(params),
    authModal: async () => ({ address: A }),
    fetchAddress: async () => ({ address: A }),
    getNetwork: async () => { throw { code: -3, message: 'unsupported' }; },
    signTransaction: async (xdr, opts) => { calls.sign.push(opts); return { signedTxXdr: 'signed', signerAddress: opts.address }; },
    disconnect: async () => { calls.disconnects++; },
    selectedModule: { productId: 'albedo' },
    ...over,
  };
  return { kit, calls };
}
function fakeImporter({ failOn } = {}) {
  const seen = [];
  const kitHolder = fakeKit();
  class Mod { constructor(params) { this.params = params; } }
  const importer = async url => {
    seen.push(url);
    if (failOn && url.includes(failOn)) throw new Error('boom');
    if (url === WALLET_KIT_URLS.sdk) return { StellarWalletsKit: kitHolder.kit };
    if (url === WALLET_KIT_URLS.varial) return { VarialModule: class extends Mod { productId = 'varial'; } };
    if (url === WALLET_KIT_URLS.albedo) return { AlbedoModule: class extends Mod { productId = 'albedo'; } };
    if (url === WALLET_KIT_URLS.lobstr) return { LobstrModule: class extends Mod { productId = 'lobstr'; } };
    if (url === WALLET_KIT_URLS.xbullConnect) return { xBullWalletConnect: class { closeConnections() {} } };
    if (url === WALLET_KIT_URLS.walletConnect) return { WalletConnectModule: class extends Mod { productId = 'wallet_connect'; } };
    throw new Error('unexpected ' + url);
  };
  return { importer, seen, ...kitHolder };
}

test('CDN URLs pin exact versions and the kit shares one preact build', () => {
  for (const url of Object.values(WALLET_KIT_URLS)) {
    assert.match(url, /^https:\/\/esm\.sh\/@creit\.tech\/[a-z-]+@\d+\.\d+\.\d+/);
  }
  assert.match(WALLET_KIT_URLS.sdk, /deps=preact@10\.29\.8$/);
  assert.match(WALLET_KIT_URLS.walletConnect, /deps=preact@10\.29\.8$/);
});

test('WalletConnect project id is read only from valid public config and never invented', () => {
  assert.equal(walletConnectProjectId({}), '');
  assert.equal(walletConnectProjectId(undefined), '');
  assert.equal(walletConnectProjectId({ walletConnectProjectId: 'not-a-project-id' }), '');
  assert.equal(walletConnectProjectId({ walletConnectProjectId: PROJECT_ID }), PROJECT_ID);
});

test('kit starts on Testnet with Varial, xBull, Albedo and LOBSTR; WalletConnect is skipped without project id', async () => {
  resetWalletKitForTests();
  const h = fakeImporter();
  const { walletConnect } = await loadWalletKit({ importer: h.importer, config: {}, origin: 'https://app.example' });
  assert.equal(walletConnect, false);
  assert.ok(!h.seen.includes(WALLET_KIT_URLS.walletConnect));
  const init = h.calls.init[0];
  assert.equal(init.network, PASS_PHRASE);
  assert.deepEqual(init.modules.map(m => m.productId), ['varial', 'xbull', 'albedo', 'lobstr']);
  assert.ok(init.modules.every(m => m.productIcon === '' || m.productIcon.startsWith('data:image/svg+xml')));
});

test('WalletConnect is added with Testnet chain only, telemetry off and origin metadata when configured', async () => {
  resetWalletKitForTests();
  const h = fakeImporter();
  const { walletConnect } = await loadWalletKit({ importer: h.importer, config: { walletConnectProjectId: PROJECT_ID }, origin: 'https://app.example' });
  assert.equal(walletConnect, true);
  const wc = h.calls.init[0].modules.at(-1);
  assert.equal(wc.productId, 'wallet_connect');
  assert.equal(wc.params.projectId, PROJECT_ID);
  assert.deepEqual(wc.params.allowedChains, ['stellar:testnet','stellar:pubnet']);
  assert.equal(wc.params.signClientOptions.telemetryEnabled, false);
  assert.equal(wc.params.metadata.url, 'https://app.example');
});

test('a failing WalletConnect import degrades gracefully; a failing kit import reports kit_unavailable and can retry', async () => {
  resetWalletKitForTests();
  const degraded = fakeImporter({ failOn: '/modules/wallet-connect' });
  const res = await loadWalletKit({ importer: degraded.importer, config: { walletConnectProjectId: PROJECT_ID }, origin: 'https://x' });
  assert.equal(res.walletConnect, false);
  assert.equal(degraded.calls.init[0].modules.length, 4);

  resetWalletKitForTests();
  await assert.rejects(() => loadWalletKit({ importer: fakeImporter({ failOn: '/sdk' }).importer, config: {} }), err => err.code === KIT_UNAVAILABLE && /selector de billeteras/.test(err.message));
  const ok = fakeImporter();
  assert.ok((await loadWalletKit({ importer: ok.importer, config: {} })).kit);
  resetWalletKitForTests();
});

test('adapter connects through the kit modal and reports user cancellation clearly', async () => {
  const { kit } = fakeKit();
  const api = createKitWalletApi(kit);
  assert.deepEqual(await api.requestAccess(), { address: A });
  const cancelled = createKitWalletApi(fakeKit({ authModal: async () => { throw { code: -1, message: 'The user closed the modal.' }; } }).kit);
  await assert.rejects(() => cancelled.connect(), /cancelada/);
  const invalid = createKitWalletApi(fakeKit({ authModal: async () => ({ address: 'SECRET' }) }).kit);
  await assert.rejects(() => invalid.connect(), /cuenta inválida/);
});

test('wallets that expose their network are checked; wallets that cannot are pinned to the Testnet passphrase', async () => {
  const varial = createKitWalletApi(fakeKit({ selectedModule: { productId: 'varial' }, getNetwork: async () => ({ network: 'PUBLIC', networkPassphrase: 'Public Global Stellar Network ; September 2015' }) }).kit);
  await assert.rejects(() => connectTestnetWallet(varial), /Testnet/);
  const varialTestnet = createKitWalletApi(fakeKit({ selectedModule: { productId: 'varial' }, getNetwork: async () => ({ network: 'TESTNET', networkPassphrase: PASS_PHRASE }) }).kit);
  assert.equal(await connectTestnetWallet(varialTestnet), A);
  const albedo = createKitWalletApi(fakeKit().kit);
  assert.deepEqual(await albedo.getNetworkDetails(), { network: 'TESTNET', networkPassphrase: PASS_PHRASE, unverified: true });
  const failing = createKitWalletApi(fakeKit({ getNetwork: async () => { throw { code: -1, message: 'locked' }; } }).kit);
  await assert.rejects(() => connectTestnetWallet(failing), /locked/);
});

test('signing always requests the Testnet passphrase and rejects a different signer', async () => {
  const h = fakeKit();
  const api = createKitWalletApi(h.kit);
  await api.connect();
  const res = await api.signTransaction('xdr', { network: 'PUBLIC', address: A });
  assert.equal(res.signedTxXdr, 'signed');
  assert.equal(h.calls.sign[0].networkPassphrase, PASS_PHRASE);
  assert.equal(h.calls.sign[0].address, A);
  const other = createKitWalletApi(fakeKit({ signTransaction: async () => ({ signedTxXdr: 'x', signerAddress: B }) }).kit);
  await assert.rejects(() => other.signTransaction('xdr', { address: A }), /no coincide/);
  const rejected = createKitWalletApi(fakeKit({ signTransaction: async () => { throw { message: 'User declined' }; } }).kit);
  await assert.rejects(() => rejected.signTransaction('xdr', { address: A }), /User declined/);
});

test('selector connection stores the active session, and a wrong-network wallet is disconnected', async () => {
  setActiveWalletApi(null);
  const h = fakeKit();
  const api = createKitWalletApi(h.kit);
  assert.equal(await connectTestnetWalletWithSelector({ api }), A);
  assert.equal(getActiveWalletApi(), api);
  setActiveWalletApi(null);
  const bad = fakeKit({ selectedModule: { productId: 'varial' }, getNetwork: async () => ({ network: 'PUBLIC', networkPassphrase: 'x' }) });
  const badApi = createKitWalletApi(bad.kit);
  await badApi.connect();
  await assert.rejects(() => connectTestnetWalletWithSelector({ api: badApi }), /Testnet/);
  assert.equal(bad.calls.disconnects, 1);
  assert.notEqual(getActiveWalletApi(), badApi);
});

function paymentHarness({ signedHash = 'a', signatures, keypairVerify } = {}) {
  const unsigned = { hash: () => Buffer.from('a'.repeat(64), 'hex'), toXDR: () => 'unsigned' };
  const signed = { hash: () => Buffer.from(signedHash.repeat(64), 'hex'), signatures };
  function mk() { return { addOperation() { return this; }, addMemo() { return this; }, setTimeout() { return this; }, build() { return unsigned; } }; }
  const sdk = {
    StrKey: { isValidEd25519PublicKey: () => true }, Horizon: { Server: class {} }, Asset: { native: () => ({}) },
    Networks: { TESTNET: PASS_PHRASE }, TransactionBuilder: Object.assign(mk, { fromXDR: () => signed }),
    Operation: { payment: o => o }, Memo: { text: () => ({}) },
    ...(keypairVerify ? { Keypair: { fromPublicKey: () => ({ verify: keypairVerify }) } } : {}),
  };
  let submits = 0;
  const server = { loadAccount: async () => ({ balances: [{ asset_type: 'native', balance: '50' }] }), fetchBaseFee: async () => 100, submitTransaction: async () => { submits++; return { successful: true, hash: 'a'.repeat(64) }; } };
  return { sdk, server, submits: () => submits };
}

test('payment through the kit adapter keeps every guarantee: sender match, reviewed hash, signer key', async () => {
  const mkApi = over => createKitWalletApi(fakeKit(over).kit);
  const ok = paymentHarness();
  const res = await sendTestnetPayment({ source: A, destination: B, amount: '2' }, { sdk: ok.sdk, server: ok.server, api: mkApi() });
  assert.equal(res.confirmed, true);
  assert.equal(ok.submits(), 1);

  const wrongSender = paymentHarness();
  await assert.rejects(() => sendTestnetPayment({ source: B, destination: A, amount: '2' }, { sdk: wrongSender.sdk, server: wrongSender.server, api: mkApi() }), /no coincide con el remitente/);
  assert.equal(wrongSender.submits(), 0);

  const swapped = paymentHarness({ signedHash: 'b' });
  await assert.rejects(() => sendTestnetPayment({ source: A, destination: B, amount: '2' }, { sdk: swapped.sdk, server: swapped.server, api: mkApi() }), /diferente a la revisada/);
  assert.equal(swapped.submits(), 0);

  const unsignedResponse = paymentHarness({ signatures: [] });
  await assert.rejects(() => sendTestnetPayment({ source: A, destination: B, amount: '2' }, { sdk: unsignedResponse.sdk, server: unsignedResponse.server, api: mkApi() }), /firma no corresponde/);

  const foreignKey = paymentHarness({ signatures: [{ signature: () => 'sig' }], keypairVerify: () => false });
  await assert.rejects(() => sendTestnetPayment({ source: A, destination: B, amount: '2' }, { sdk: foreignKey.sdk, server: foreignKey.server, api: mkApi() }), /firma no corresponde/);
  assert.equal(foreignKey.submits(), 0);

  const validKey = paymentHarness({ signatures: [{ signature: () => 'sig' }], keypairVerify: () => true });
  assert.equal((await sendTestnetPayment({ source: A, destination: B, amount: '2' }, { sdk: validKey.sdk, server: validKey.server, api: mkApi() })).confirmed, true);
});

test('local xBull module wraps xbull-wallet-connect and always closes its bridge', async () => {
  const log = [];
  class Bridge {
    async connect() { log.push('connect'); return A; }
    async sign(args) { log.push(args); return 'signed-xdr'; }
    closeConnections() { log.push('closed'); }
  }
  const mod = createXBullModule(Bridge);
  assert.equal(mod.productId, 'xbull');
  assert.deepEqual(await mod.getAddress(), { address: A });
  const res = await mod.signTransaction('xdr', { address: A, networkPassphrase: PASS_PHRASE });
  assert.deepEqual(res, { signedTxXdr: 'signed-xdr', signerAddress: A });
  assert.deepEqual(log[2], { xdr: 'xdr', publicKey: A, network: PASS_PHRASE });
  assert.equal(log.filter(x => x === 'closed').length, 2);
  await assert.rejects(() => mod.getNetwork(), err => err.code === -3);
});

test('public build config exposes only a well-formed WalletConnect project id', async () => {
  const { loadPublicConfig } = await import('../scripts/public-config.mjs');
  const previous = process.env.WALLETCONNECT_PROJECT_ID;
  try {
    process.env.WALLETCONNECT_PROJECT_ID = PROJECT_ID;
    assert.equal(loadPublicConfig('/nonexistent').walletConnectProjectId, PROJECT_ID);
    process.env.WALLETCONNECT_PROJECT_ID = 'sk_secret_not_a_project_id';
    assert.equal(loadPublicConfig('/nonexistent').walletConnectProjectId, '');
    delete process.env.WALLETCONNECT_PROJECT_ID;
    assert.equal(loadPublicConfig('/nonexistent').walletConnectProjectId, '');
  } finally {
    if (previous === undefined) delete process.env.WALLETCONNECT_PROJECT_ID; else process.env.WALLETCONNECT_PROJECT_ID = previous;
  }
});
