// Mocks for the escrow e2e: no Supabase, Trustless Work, wallet or Stellar network is contacted.
// The browser gets a fake Supabase client (window.supabase), a fake Freighter-style wallet, a fake Stellar SDK module
// and the three /api/escrow-* endpoints are answered by `escrowServer`, a tiny state machine that moves the escrow
// like the real backend would after the chain confirms each signed transaction.
export const ESCROW_ID = '3f2b8c1e-5d4a-4e7b-9a10-0c6d2e8f1a77';
export const TX_HASH = 'a'.repeat(64);
export const CONTRACT_ID = `C${'D'.repeat(55)}`;
const USDC_ISSUER = 'GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5';
const SUPABASE_URL = 'https://e2e-project.supabase.co';
const SUPABASE_KEY = `sb_publishable_${'e'.repeat(30)}`;

export function escrowRow(merchantAddress, over = {}) {
  return {
    business_name: 'Café Andino', amount: '5.0000000', asset_code: 'USDC', asset_issuer: USDC_ISSUER, concept: 'Pedido 42',
    status: 'draft', expires_at: '2099-01-01T00:00:00Z', merchant_address: merchantAddress, wallet_verified: true,
    contract_id: null, payer_address: null, network: 'testnet', ...over,
  };
}

/** Routes config, CDN scripts and the Stellar SDK so the page runs offline. `user` null = anonymous visitor. */
export async function mockPlatform(page, { user = null, payerAddress = '' } = {}) {
  await page.route('**/config.js', route => route.fulfill({
    contentType: 'text/javascript',
    body: `window.AYNQORA_CONFIG=${JSON.stringify({ supabaseUrl: SUPABASE_URL, supabasePublishableKey: SUPABASE_KEY })};`,
  }));
  await page.route(/https:\/\/(cdn\.jsdelivr\.net|unpkg\.com)\/.*/, route => route.abort());
  await page.route('https://esm.sh/**', route => {
    if (!route.request().url().includes('stellar-sdk')) return route.abort();
    return route.fulfill({
      contentType: 'text/javascript', headers: { 'access-control-allow-origin': '*' },
      body: `export const Networks={TESTNET:'Test SDF Network ; September 2015'};
export const StrKey={isValidEd25519PublicKey:()=>true};
export const TransactionBuilder={fromXDR:()=>({hash:()=>({toString:()=>'${TX_HASH}'}),source:'${payerAddress}'})};`,
    });
  });
  await page.addInitScript(({ user: fakeUser, payer }) => {
    const chain = new Proxy(function chainStub() {}, {
      get: (_t, key) => (key === 'then' ? resolve => resolve({ data: [], error: null }) : () => chain),
      apply: () => chain,
    });
    window.__signed = [];
    window.supabase = {
      createClient: () => ({
        from: () => chain,
        rpc: async () => {
          const res = await fetch('/__test/rpc/ayn_public_escrow');
          return { data: await res.json(), error: null };
        },
        auth: {
          getUser: async () => ({ data: { user: fakeUser }, error: null }),
          getSession: async () => ({ data: { session: fakeUser ? { access_token: 'e2e-token' } : null }, error: null }),
          onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),
          signInWithPassword: async () => ({ data: {}, error: null }),
          signOut: async () => ({ error: null }),
        },
      }),
    };
    if (payer) {
      window.freighterApi = {
        isConnected: async () => ({ isConnected: true }),
        requestAccess: async () => ({ address: payer }),
        getNetworkDetails: async () => ({ network: 'TESTNET', networkPassphrase: 'Test SDF Network ; September 2015' }),
        signTransaction: async xdr => { window.__signed.push(xdr); return { signedTxXdr: xdr.replace('xdr-', 'signed-') }; },
      };
    }
  }, { user, payer: payerAddress });
}

/** Horizon account for the payer: with or without USDC. */
export async function mockPayerAccount(page, address, { usdc = '50.0000000' } = {}) {
  await page.route(`https://horizon-testnet.stellar.org/accounts/${address}`, route => route.fulfill({
    contentType: 'application/json',
    body: JSON.stringify({
      id: address, subentry_count: 1,
      balances: [
        { asset_type: 'native', balance: '100.0000000' },
        ...(usdc === null ? [] : [{ asset_type: 'credit_alphanum4', asset_code: 'USDC', asset_issuer: USDC_ISSUER, balance: usdc }]),
      ],
    }),
  }));
  await page.route(`https://horizon-testnet.stellar.org/accounts/${address}/payments**`, route => route.fulfill({
    contentType: 'application/json', body: JSON.stringify({ _embedded: { records: [] } }),
  }));
}

/** Answers the public RPC and /api/escrow-*. Returns { row, calls } (row is mutable). */
export async function escrowServer(page, merchantAddress, payerAddress, initial = {}) {
  const server = { row: escrowRow(merchantAddress, initial), calls: [] };
  const json = (route, status, body) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
  await page.route('**/__test/rpc/**', route => json(route, 200, [server.row]));
  await page.route('**/api/escrow-action', route => {
    const body = route.request().postDataJSON();
    server.calls.push(['action', body.action, body.signer]);
    return json(route, 201, { intentId: ESCROW_ID, action: body.action, unsignedXdr: `xdr-${body.action}`, txHash: TX_HASH });
  });
  await page.route('**/api/escrow-submit', route => {
    const body = route.request().postDataJSON();
    const action = body.signedXdr.replace('signed-', '');
    server.calls.push(['submit', action]);
    const next = {
      deploy: { status: 'awaiting_funding', payer_address: payerAddress, contract_id: CONTRACT_ID },
      fund: { status: 'funded' }, approve_release: { status: 'released' }, dispute: { status: 'disputed' }, deliver: { status: 'delivered' },
    }[action];
    Object.assign(server.row, next);
    return json(route, 200, { status: 'submitted', txHash: TX_HASH, ledger: 1, escrowStatus: server.row.status });
  });
  await page.route('**/api/escrow-sync', route => json(route, 200, { escrowId: ESCROW_ID, status: server.row.status, changed: false }));
  return server;
}
