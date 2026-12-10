import test from 'node:test';
import assert from 'node:assert/strict';
import { walletPaymentUrl, parseWalletPaymentQr, receiveQrPayload, safeQrFilename } from '../src/qr-flow.js';
import { resolvePage } from '../src/routes.js';

const ADDRESS='G'+'A'.repeat(55);
const CARD='AYN-'+'A1B2C3D4E5F60718293A';

test('linked Stellar wallet produces a public, amount-free QR payment URL',()=>{
  const url=walletPaymentUrl(ADDRESS);
  assert.equal(url,'https://aynqora.vercel.app/#/pay-wallet/'+ADDRESS);
  assert.equal(parseWalletPaymentQr(url),ADDRESS);
  assert.ok(!url.includes('secret'));
  assert.throws(()=>walletPaymentUrl('S'+'A'.repeat(55)),/dirección/);
});

test('public wallet QR scanner rejects untrusted URLs and invalid identifiers',()=>{
  const trusted=walletPaymentUrl(ADDRESS);
  assert.equal(parseWalletPaymentQr(trusted),ADDRESS);
  assert.equal(parseWalletPaymentQr('https://aynqora.vercel.app.attacker.invalid/#/pay-wallet/'+ADDRESS),null);
  assert.equal(parseWalletPaymentQr('https://attacker.invalid/#/pay-wallet/'+ADDRESS),null);
  assert.equal(parseWalletPaymentQr('https://aynqora.vercel.app/#/pay-wallet/INVALID'),null);
  assert.equal(parseWalletPaymentQr('javascript:alert(1)'),null);
});

test('receive QR automatically prefers a one-time AYNQORA card when available',()=>{
  const qr=receiveQrPayload({cardId:CARD,address:ADDRESS,origin:'https://aynqora.vercel.app'});
  assert.equal(qr.kind,'card');
  assert.equal(qr.label,CARD);
  assert.equal(qr.payload,'https://aynqora.vercel.app/#/pay/'+CARD);
  assert.doesNotMatch(qr.payload,/G[A-Z2-7]{55}/);
});

test('receive QR works without a virtual card and ignores invalid accounts',()=>{
  assert.deepEqual(receiveQrPayload({address:ADDRESS}),{kind:'wallet',label:ADDRESS,payload:walletPaymentUrl(ADDRESS)});
  assert.equal(receiveQrPayload({address:'BAD'}),null);
  assert.equal(receiveQrPayload({}),null);
});

test('QR PNG download filename is sanitized and follows Testnet scope',()=>{
  assert.equal(safeQrFilename('receive'),'aynqora-receive-testnet.png');
  assert.equal(safeQrFilename('../malicious name'),'aynqora-maliciousname-testnet.png');
});

test('wallet public QR route is readable without signing in, private receive route stays private',()=>{
  assert.equal(resolvePage('#/pay-wallet/'+ADDRESS,false,'anonymous').page,'pay-wallet');
  assert.equal(resolvePage('#/app/receive',false,'anonymous').page,'login');
  assert.equal(resolvePage('#/app/receive',true,'authenticated').page,'receive');
  const guest=resolvePage('#/explore/receive',false,'anonymous');
  assert.deepEqual({page:guest.page,guest:guest.guest},{page:'receive',guest:true});
});
