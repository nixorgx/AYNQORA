import test from 'node:test';
import assert from 'node:assert/strict';
import { resolvePage } from '../src/routes.js';
import { createGuestStore } from '../src/demo-store.js';
import { verifyTestnetPayment } from '../src/stellar.js';

const ADDRESS='G'+'A'.repeat(55);
const HASH='a'.repeat(64);
function makeStorage() {
  const values=new Map();
  return { getItem(key){return values.get(key)||null;},setItem(key,value){values.set(key,String(value));},removeItem(key){values.delete(key);},values };
}
function proofFetch(req,hash=HASH,{memo=req.memo,recipient=req.address,amount=req.amount,confirmed=true}={}) {
  return async url => {
    const payload=url.endsWith('/operations?limit=200')
      ? {_embedded:{records:[{type:'payment',to:recipient,asset_type:'native',amount}]}}
      : {successful:confirmed,hash,memo_type:'text',memo,created_at:new Date(Date.now()).toISOString()};
    return {status:200,ok:true,json:async()=>payload};
  };
}
test('public Testnet pages unlock only public tools; secure /app routes stay guarded',()=>{
  for(const page of ['overview','wallet','send','requests','scan','transactions','business']){
    assert.deepEqual(resolvePage(`#/demo/${page}`,false,'unconfigured'),{page,requested:null,guest:true});
    assert.equal(resolvePage(`#/app/${page}`,false,'unconfigured').page,'login');
  }
  assert.equal(resolvePage('#/demo/garbage').page,'overview');
  assert.equal(resolvePage('#/app/send',true,'authenticated').page,'send');
});
test('guest requests are local, account-free, and never marked paid during creation',async()=>{
  const storage=makeStorage(),store=createGuestStore({storage});
  await store.saveWallet(null,ADDRESS);
  assert.equal(await store.getWallet(),ADDRESS);
  const id='00000000-0000-4000-8000-000000000001';
  const entry=await store.createRequest(null,{id,address:ADDRESS,amount:'1.5',assetCode:'XLM',concept:'Pago local'});
  assert.equal(entry.status,'pending');
  assert.equal(entry.network,'testnet');
  assert.match(entry.memo,/^AQ/);
  assert.equal((await store.getRequests()).length,1);
  assert.equal((await createGuestStore({storage}).getRequests())[0].id,id);
  assert.ok(!storage.values.has('password'));
  await assert.rejects(()=>store.createRequest(null,{id:'next',address:ADDRESS,amount:'1',assetCode:'USDC'}),/emisor/i);
  await store.removeWallet(null,ADDRESS);
  assert.equal(await store.getWallet(),'');
});
test('Horizon proof validates exact memo, asset, destination, amount and confirmed status',async()=>{
  const time=new Date().toISOString();
  const req={network:'testnet',address:ADDRESS,amount:'1.5',assetCode:'XLM',assetIssuer:'',memo:'AQTEST0001',createdAt:time,expiresAt:new Date(Date.now()+86400000).toISOString()};
  const valid=await verifyTestnetPayment(req,HASH,proofFetch(req));
  assert.equal(valid.confirmed,true);
  await assert.rejects(()=>verifyTestnetPayment(req,HASH,proofFetch(req,HASH,{memo:'AQOTHER'})),/memo/);
  await assert.rejects(()=>verifyTestnetPayment(req,HASH,proofFetch(req,HASH,{amount:'1.0'})),/monto/);
  await assert.rejects(()=>verifyTestnetPayment(req,HASH,proofFetch(req,HASH,{recipient:'G'+'B'.repeat(55)})),/destinatario/);
  await assert.rejects(()=>verifyTestnetPayment(req,HASH,proofFetch(req,HASH,{confirmed:false})),/confirmó/);
});
test('guest payment is stored as verified only after live proof; duplicate hash is rejected',async()=>{
  const storage=makeStorage();const store=createGuestStore({storage});
  const first=await store.createRequest(null,{id:'11111111-1111-4111-8111-111111111111',address:ADDRESS,amount:'2',assetCode:'XLM'});
  const second=await store.createRequest(null,{id:'22222222-2222-4222-8222-222222222222',address:ADDRESS,amount:'2',assetCode:'XLM'});
  const fetcher=proofFetch(first,HASH);
  const guest=createGuestStore({storage,fetcher});
  assert.deepEqual((await guest.getRequests()).map(x=>x.status),['pending','pending']);
  await guest.verifyRequest(first.id,HASH);
  assert.equal((await guest.getRequests()).find(x=>x.id===first.id).status,'paid');
  await assert.rejects(()=>guest.verifyRequest(second.id,HASH),/otra solicitud/);
  assert.deepEqual((await guest.getRequests()).find(x=>x.id===second.id).status,'pending');
});
