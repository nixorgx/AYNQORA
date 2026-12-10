import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PASS_PHRASE, isPublicKey, cleanAmount, amountToUnits, makePaymentUri,
  makeMemo, shorten, escapeHtml, classifyPayment, deriveBalances,
} from '../src/utils.js';
import { fetchAccountSnapshot, verifyRequest } from '../src/stellar.js';

const ACCOUNT = 'G' + 'A'.repeat(55);
const OTHER = 'G' + 'B'.repeat(55);
function response(body,status=200) {return {ok:status>=200&&status<300,status,json:async()=>body};}

test('accepts canonical-looking public keys, rejects secrets',()=>{
  assert.equal(isPublicKey(ACCOUNT),true);
  assert.equal(isPublicKey('S'+'A'.repeat(55)),false);
  assert.equal(isPublicKey('GABC'),false);
  assert.equal(isPublicKey('G'+'0'.repeat(55)),false);
});
test('positive amounts limited to 7 decimals',()=>{
  for(const amount of ['0','-1','1e3','0.00000001','1.23456789','1,4','  ','01']) assert.equal(cleanAmount(amount),null,amount);
  assert.equal(cleanAmount('0.0000001'),'0.0000001');
  assert.equal(cleanAmount('100.25'),'100.25');
});
test('decimal normalized exact to 7 units',()=>{
  assert.equal(amountToUnits('25.5000000'),amountToUnits('25.50'));
  assert.equal(amountToUnits('0.0000001'),1n);
  assert.equal(amountToUnits('0'),null);
});
test('payment URI is SEP-7 Testnet, includes memo but no secrets',()=>{
  const url=makePaymentUri({address:ACCOUNT,amount:'10.5',memo:'AQTEST'});
  assert.ok(url.startsWith('web+stellar:pay?'));
  const p=new URLSearchParams(url.split('?')[1]);
  assert.equal(p.get('destination'),ACCOUNT);
  assert.equal(p.get('amount'),'10.5');
  assert.equal(p.get('memo'),'AQTEST');
  assert.equal(p.get('memo_type'),'MEMO_TEXT');
  assert.equal(p.get('network_passphrase'),PASS_PHRASE);
});
test('issued assets require valid issuer and memo <=28 chars',()=>{
  assert.throws(()=>makePaymentUri({address:ACCOUNT,amount:'1',assetCode:'USDC'}));
  assert.throws(()=>makePaymentUri({address:ACCOUNT,amount:'1',memo:'x'.repeat(29)}));
  const uri=makePaymentUri({address:ACCOUNT,amount:'2',assetCode:'USDC',assetIssuer:OTHER});
  assert.ok(uri.includes('asset_code=USDC'));
  assert.ok(uri.includes('asset_issuer='+OTHER));
});
test('memo remains short ASCII and predictable for each request',()=>{
  const memo=makeMemo('2ac83956-0000-4aaa-1234');
  assert.match(memo,/^AQ[A-Z0-9]{1,17}$/);
});
test('HTML escaping protects text and attributes',()=>{
  assert.equal(escapeHtml(`<script title="x">&'`),'&lt;script title=&quot;x&quot;&gt;&amp;&#39;');
});
test('shorten keeps a useful prefix and suffix',()=>{
  assert.ok(shorten(ACCOUNT).includes('\u2026'));
});
test('maps native and issued balances only',()=>{
  const arr=deriveBalances({balances:[{asset_type:'native',balance:'1.1'},{asset_type:'credit_alphanum4',asset_code:'USDC',asset_issuer:OTHER,balance:'2.4'}]});
  assert.deepEqual(arr.map(x=>x.code),['XLM','USDC']);
});
test('classifies real Horizon payment direction',()=>{
  const item=classifyPayment({id:'9',to:ACCOUNT,from:OTHER,asset_type:'native',amount:'20.0000000'},ACCOUNT);
  assert.equal(item.direction,'received');
  assert.equal(item.asset,'XLM');
});
test('Horizon account snapshot rejects invalid addresses before any requests',async()=>{
  let calls=0;
  await assert.rejects(fetchAccountSnapshot('NOT-A-KEY',()=>{calls++;}),/p.blica/i);
  assert.equal(calls,0);
});
test('Horizon snapshot only displays actual payment records',async()=>{
  const fetcher=async(url)=>url.includes('/payments?')
    ?response({_embedded:{records:[{type:'payment',id:'1',to:ACCOUNT,from:OTHER,asset_type:'native',amount:'3',transaction_hash:'abc',created_at:'2026-12-09T10:00:00Z'},{type:'manage_sell_offer'}]}})
    :response({balances:[{asset_type:'native',balance:'20.00'}]});
  const snapshot=await fetchAccountSnapshot(ACCOUNT,fetcher);
  assert.equal(snapshot.balances[0].code,'XLM');
  assert.equal(snapshot.payments.length,1);
  assert.equal(snapshot.payments[0].amount,'3');
});
test('paid request only if successful transaction matches memo, destination, asset and amount',async()=>{
  const base={address:ACCOUNT,amount:'25.50',assetCode:'XLM',assetIssuer:'',memo:'AQZ2026',createdAt:'2026-12-09T09:00:00Z'};
  const pay={type:'payment',to:ACCOUNT,from:OTHER,asset_type:'native',amount:'25.5000000',transaction_hash:'a'.repeat(64),created_at:'2026-12-09T10:00:00Z'};
  const fetcher=async url=>url.includes('/payments?')?response({_embedded:{records:[pay]}}):response({successful:true,memo_type:'text',memo:base.memo});
  assert.equal((await verifyRequest(base,fetcher)).hash,pay.transaction_hash);
  assert.equal(await verifyRequest({...base,memo:'wrong'},fetcher),null);
  assert.equal(await verifyRequest({...base,amount:'35'},fetcher),null);
});
