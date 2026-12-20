import {test,expect} from '@playwright/test';
import {makeTestPublicKey,stubHorizon} from './helpers.js';
const address=makeTestPublicKey(9);
const pass='Public Global Stellar Network ; September 2015';
async function setup(page,network=pass){
  await stubHorizon(page);
  await page.route('**/varial-sdk@*/**',route=>route.abort());
  await page.route('**/qrcodejs@*/**',route=>route.abort());
  await page.addInitScript(({address,network})=>{
    window.freighterApi={getAddress:async()=>({address}),requestAccess:async()=>({address}),getNetworkDetails:async()=>({networkPassphrase:network})};
    window.QRCode=class {static CorrectLevel={M:0};constructor(el,opts){el.dataset.uri=opts.text;}};
  },{address,network});
  await page.route('https://horizon.stellar.org/**',route=>{
    const req=route.request();
    expect(req.method()).toBe('GET');
    return route.fulfill({json:req.url().includes('/payments?')?{_embedded:{records:[]}}:
      {account_id:address,balances:[{asset_type:'native',balance:'42.1234567'}]}});
  });
  await page.goto('/#/explore/wallet');
  await page.locator('[data-action="network-mainnet"]').click();
}
for(const width of [320,390,768,1280])test('public wallet separation at '+width,async({page})=>{
  await page.setViewportSize({width,height:800});
  await setup(page);
  await page.locator('[data-action="mainnet-connect"]').click();
  await expect(page.locator('main')).toContainText('42.1234567');
  const qr=page.locator('#mainnet-receive-qr');
  await expect(qr).toHaveAttribute('data-uri',/web\+stellar:pay/);
  const link=new URL(await qr.getAttribute('data-uri'));
  expect(link.searchParams.get('network_passphrase')).toBe(pass);
  expect(link.searchParams.get('destination')).toBe(address);
  await expect(page.locator('#send-form,#mainnet-send-form,#address-form')).toHaveCount(0);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth)).toBeLessThanOrEqual(1);
  await page.locator('[data-action="network-testnet"]').click();
  await expect(page.locator('#wallet-address')).not.toHaveValue(address);
  await expect(page.locator('main')).not.toContainText('42.1234567');
  await page.reload();
  await expect(page.locator('[data-action="network-testnet"]')).toHaveAttribute('aria-pressed','true');
});
test('a Testnet extension cannot connect to Mainnet',async({page})=>{
  await setup(page,'Test SDF Network ; September 2015');
  await page.locator('[data-action="mainnet-connect"]').click();
  // announceRenderedAlerts relays the alert to the persistent live region.
  await expect(page.locator('.mainnet-section')).toContainText('Revisa la dirección');
  await expect(page.locator('.mainnet-section')).not.toContainText('42.1234567');
  await expect(page.locator('#mainnet-receive-qr')).toHaveCount(0);
});
test('watch-only does not expose receive QR',async({page})=>{
  await setup(page);
  await page.locator('#mainnet-address').fill(address);
  await page.locator('#mainnet-lookup-form button').click();
  await expect(page.locator('main')).toContainText('42.1234567');
  await expect(page.locator('#mainnet-receive-qr')).toHaveCount(0);
});

test('leaving Mainnet discards an outstanding lookup',async({page})=>{
  await setup(page);
  let release;
  const gate=new Promise(resolve=>{release=resolve;});
  await page.route('https://horizon.stellar.org/**',async route=>{await gate; await route.fallback();});
  const started=page.waitForRequest(req=>req.url().startsWith('https://horizon.stellar.org/accounts/'));
  await page.locator('[data-action="mainnet-connect"]').click();
  await started;
  await page.locator('[data-action="network-testnet"]').click();
  const done=page.waitForResponse(res=>res.url().includes('horizon.stellar.org/accounts/'));
  release();
  await done;
  await page.locator('[data-action="network-mainnet"]').click();
  await expect(page.locator('[data-action="mainnet-connect"]')).toBeVisible();
  await expect(page.locator('main')).not.toContainText('42.1234567');
});

test('changing the extension account clears the old QR',async({page})=>{
  await setup(page);
  await page.locator('[data-action="mainnet-connect"]').click();
  await expect(page.locator('#mainnet-receive-qr')).toHaveCount(1);
  await page.evaluate(next=>{
    window.freighterApi.getAddress=async()=>({address:next});
    window.dispatchEvent(new Event('focus'));
  },makeTestPublicKey(2));
  await expect(page.locator('#mainnet-receive-qr')).toHaveCount(0);
  await expect(page.locator('.mainnet-section')).toContainText('Revisa la dirección');
});
