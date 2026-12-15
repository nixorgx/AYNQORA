import { PASS_PHRASE, isPublicKey } from './utils.js';

// Adaptador de Stellar Wallets Kit (https://stellarwalletskit.dev) para un sitio sin bundler.
// Se carga bajo demanda desde esm.sh con versión exacta (los módulos dinámicos no llevan SRI).
export const WALLET_KIT_VERSION = '2.8.0';
const KIT_BASE = `https://esm.sh/@creit.tech/stellar-wallets-kit@${WALLET_KIT_VERSION}`;
// Sin esto esm.sh mezcla preact 10.29.8 (kit) con preact 11.x (peer de @preact/signals) y el modal no pinta.
// Todos los módulos del kit con estado compartido (sdk, WalletConnect) deben usar el mismo ?deps.
const KIT_DEPS = '?deps=preact@10.29.8';
// esm.sh no detecta los exports nombrados de @stellar/freighter-api (UMD), así que el módulo Varial se
// pide con ?bundle (solo usa utilidades sin estado del kit). El módulo xBull del kit falla incluso con
// ?bundle, por lo que se usa la librería oficial xbull-wallet-connect (?bundle) con un módulo local.
export const WALLET_KIT_URLS = Object.freeze({
  sdk: `${KIT_BASE}/sdk${KIT_DEPS}`,
  varial: `${KIT_BASE}/modules/varial?bundle`,
  xbullConnect: 'https://esm.sh/@creit.tech/xbull-wallet-connect@0.4.0?bundle',
  albedo: `${KIT_BASE}/modules/albedo${KIT_DEPS}`,
  lobstr: `${KIT_BASE}/modules/lobstr${KIT_DEPS}`,
  walletConnect: `${KIT_BASE}/modules/wallet-connect${KIT_DEPS}`,
});
const WALLET_CONNECT_TESTNET_CHAIN = 'stellar:testnet';
const WALLET_CONNECT_PUBLIC_CHAIN = 'stellar:pubnet';
const PROJECT_ID_PATTERN = /^[a-f0-9]{32}$/i;
const UNSUPPORTED_CODE = -3;
// Módulos del kit 2.8.0 cuyo signMessage rechaza siempre con code -3 (Albedo; el módulo xBull local de este archivo).
// LOBSTR, Varial y WalletConnect sí lo implementan (WalletConnect depende además de la billetera enlazada).
const SIGN_MESSAGE_UNSUPPORTED = new Set(['albedo', 'xbull']);

export const KIT_UNAVAILABLE = 'kit_unavailable';

const MODAL_CLOSED = /closed the modal/i;

function normalizeError(err, fallback) {
  const message = MODAL_CLOSED.test(String(err?.message || ''))
    ? 'Selección de billetera cancelada.'
    : err?.message || (typeof err === 'string' && err) || fallback;
  const error = new Error(message);
  if (err?.code !== undefined) error.code = err.code;
  return error;
}

// El projectId de WalletConnect es público por diseño (se restringe por dominio en Reown),
// pero nunca se inventa: si falta o no tiene el formato esperado, WalletConnect se omite.
export function walletConnectProjectId(config = globalThis.window?.AYNQORA_CONFIG) {
  const id = String(config?.walletConnectProjectId || '').trim();
  return PROJECT_ID_PATTERN.test(id) ? id : '';
}

// Los iconos remotos del kit viven en stellar.creit.tech; se sustituyen por monogramas data: para no abrir img-src.
function monogram(label, color) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48"><rect width="48" height="48" rx="12" fill="${color}"/><text x="24" y="32" font-family="sans-serif" font-size="22" font-weight="700" text-anchor="middle" fill="#fff">${label}</text></svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}
function brand(module, label, color) {
  module.productIcon = monogram(label, color);
  return module;
}

// Módulo local compatible con ModuleInterface del kit (equivale al módulo xBull del kit 2.8.0).
export function createXBullModule(XBullWalletConnect) {
  const withBridge = async run => {
    const bridge = new XBullWalletConnect();
    try { return await run(bridge); } finally { bridge.closeConnections(); }
  };
  const unsupported = name => () => Promise.reject({ code: UNSUPPORTED_CODE, message: `xBull no admite "${name}".` });
  return {
    moduleType: 'HOT_WALLET',
    productId: 'xbull',
    productName: 'xBull',
    productUrl: 'https://xbull.app',
    productIcon: '',
    isAvailable: async () => true,
    getAddress: async () => ({ address: await withBridge(bridge => bridge.connect()) }),
    signTransaction: async (xdr, opts = {}) => ({
      signedTxXdr: await withBridge(bridge => bridge.sign({ xdr, publicKey: opts.address, network: opts.networkPassphrase })),
      signerAddress: opts.address,
    }),
    signAuthEntry: unsupported('signAuthEntry'),
    signMessage: unsupported('signMessage'),
    getNetwork: unsupported('getNetwork'),
  };
}

function walletConnectParams(projectId, origin) {
  return {
    projectId,
    metadata: {
      name: 'AYNQORA',
      description: 'Pagos en Stellar Mainnet y Testnet',
      url: origin,
      icons: [`${origin}/assets/aynqora-original-mark.png`],
    },
    // Testnet obligatoria: el valor por defecto del módulo es pubnet.
    allowedChains: [WALLET_CONNECT_TESTNET_CHAIN, WALLET_CONNECT_PUBLIC_CHAIN],
    signClientOptions: { telemetryEnabled: false },
    appKitOptions: {
      enableWalletGuide: false,
      features: { analytics: false, email: false, socials: false, swaps: false, onramp: false, send: false, receive: false, history: false },
    },
  };
}

let kitPromise = null;

export async function loadWalletKit({ importer = url => import(url), config, origin = globalThis.location?.origin || '', networkPassphrase = PASS_PHRASE } = {}) {
  if (kitPromise) {
    const loaded = await kitPromise;
    if(typeof loaded.kit.setNetwork==='function')loaded.kit.setNetwork(networkPassphrase);
    else if(networkPassphrase!==PASS_PHRASE)throw new Error('Este selector no admite cambiar a Mainnet.');
    return loaded;
  }
  const attempt = (async () => {
    let sdk, varial, xbullConnect, albedo, lobstr;
    try {
      [sdk, varial, xbullConnect, albedo, lobstr] = await Promise.all([
        importer(WALLET_KIT_URLS.sdk), importer(WALLET_KIT_URLS.varial), importer(WALLET_KIT_URLS.xbullConnect),
        importer(WALLET_KIT_URLS.albedo), importer(WALLET_KIT_URLS.lobstr),
      ]);
    } catch (err) {
      const error = new Error('No se pudo cargar el selector de billeteras. Revisa tu conexión e intenta de nuevo.');
      error.code = KIT_UNAVAILABLE;
      error.cause = err;
      throw error;
    }
    const modules = [
      brand(new varial.VarialModule(), 'V', '#5b3df5'),
      brand(createXBullModule(xbullConnect.xBullWalletConnect), 'xB', '#0f9d8a'),
      brand(new albedo.AlbedoModule(), 'A', '#1f6feb'),
      brand(new lobstr.LobstrModule(), 'L', '#1a1a2e'),
    ];
    let walletConnect = false;
    const projectId = walletConnectProjectId(config);
    if (projectId) {
      try {
        const wc = await importer(WALLET_KIT_URLS.walletConnect);
        modules.push(brand(new wc.WalletConnectModule(walletConnectParams(projectId, origin)), 'WC', '#3b99fc'));
        walletConnect = true;
      } catch { /* WalletConnect es opcional: el resto de billeteras sigue disponible. */ }
    }
    const kit = sdk.StellarWalletsKit;
    kit.init({ modules, network: networkPassphrase, authModal: { showInstallLabel: true, hideUnsupportedWallets: false } });
    return { kit, walletConnect };
  })();
  kitPromise = attempt;
  try { return await attempt; } catch (err) { kitPromise = null; throw err; }
}

export function resetWalletKitForTests() { kitPromise = null; }

// Adaptador con la misma forma que la API de la extensión (isConnected / requestAccess /
// getNetworkDetails / signTransaction), para que wallet.js conserve todas sus verificaciones.
export function createKitWalletApi(kit, { passphrase = PASS_PHRASE } = {}) {
  let address = '';
  const selectedId = () => { try { return kit.selectedModule?.productId || ''; } catch { return ''; } };
  const selectedName = () => { try { return kit.selectedModule?.productName || ''; } catch { return ''; } };

  async function connect() {
    let result;
    try { result = await kit.authModal(); } catch (err) { throw normalizeError(err, 'No se pudo conectar la billetera.'); }
    if (!isPublicKey(result?.address)) throw new Error('La billetera devolvió una cuenta inválida.');
    address = result.address;
    return { address };
  }

  return {
    kind: 'wallet-kit',
    connect,
    get walletId() { return selectedId(); },
    get walletName() { return selectedName() || selectedId(); },
    // false cuando el módulo activo no puede firmar mensajes (SEP-53): permite avisar antes de ofrecer la verificación.
    get supportsSignMessage() { return !SIGN_MESSAGE_UNSUPPORTED.has(selectedId()); },
    async isConnected() { return { isConnected: true }; },
    async requestAccess() {
      if (!address) return connect();
      // Varial permite releer la cuenta activa sin ventana emergente; el resto se mantiene en caché.
      if (selectedId() === 'varial') {
        try { address = (await kit.fetchAddress()).address; } catch (err) { throw normalizeError(err, 'No se pudo leer la cuenta de la billetera.'); }
      }
      return { address };
    },
    async getNetworkDetails() {
      try {
        const net = await kit.getNetwork();
        return { network: String(net?.network || ''), networkPassphrase: net?.networkPassphrase };
      } catch (err) {
        if (err?.code !== UNSUPPORTED_CODE) return { error: { message: normalizeError(err, 'No se pudo comprobar la red de la billetera.').message } };
        // xBull, Albedo, LOBSTR y WalletConnect no exponen su red: la red se impone en cada firma
        // (passphrase de Testnet, cadena stellar:testnet) y Horizon Testnet rechaza firmas de otra red.
        return { network: passphrase === PASS_PHRASE ? 'TESTNET' : 'PUBLIC', networkPassphrase: passphrase, unverified: true };
      }
    },
    async signTransaction(xdr, opts = {}) {
      const signer = opts.address || address;
      let result;
      try { if(typeof kit.setNetwork==='function')kit.setNetwork(passphrase); else if(passphrase!==PASS_PHRASE)throw new Error('Selector incompatible con Mainnet.'); result = await kit.signTransaction(xdr, { networkPassphrase: passphrase, address: signer }); } catch (err) { throw normalizeError(err, 'La firma fue rechazada.'); }
      if (result?.signerAddress && result.signerAddress !== signer) throw new Error('La cuenta que firmó no coincide con el remitente seleccionado.');
      return { signedTxXdr: result?.signedTxXdr, signerAddress: result?.signerAddress };
    },
    async signMessage(message, opts = {}) {
      const signer = opts.address || address;
      let result;
      try { result = await kit.signMessage(message, { networkPassphrase: passphrase, address: signer }); } catch (err) {
        if (err?.code === UNSUPPORTED_CODE) { const error = new Error('Esta billetera no permite firmar mensajes.'); error.code = UNSUPPORTED_CODE; throw error; }
        throw normalizeError(err, 'La firma fue rechazada.');
      }
      // LOBSTR devuelve la firma como texto; el resto, { signedMessage, signerAddress }.
      if (typeof result === 'string') return { signedMessage: result, signerAddress: undefined };
      return { signedMessage: result?.signedMessage, signerAddress: result?.signerAddress };
    },
    async disconnect() {
      address = '';
      try { await kit.disconnect(); } catch { /* sesión ya cerrada */ }
    },
  };
}

// Sesión de billetera activa en esta pestaña (la API de extensión heredada sigue siendo el respaldo).
let activeApi = null;
export const getActiveWalletApi = () => activeApi || globalThis.freighterApi;
export const setActiveWalletApi = api => { activeApi = api || null; };

export async function openWalletSelector(opts = {}) {
  const passphrase = opts.passphrase || PASS_PHRASE;
  const { kit } = await loadWalletKit({...opts,networkPassphrase:passphrase});
  const api = createKitWalletApi(kit,{passphrase});
  await api.connect();
  return api;
}
