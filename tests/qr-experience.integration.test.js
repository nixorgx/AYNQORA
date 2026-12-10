import test from 'node:test';
import assert from 'node:assert/strict';

const CARD='AYN-'+'A1B2C3D4E5F60718293A';
const ADDRESS='G'+'A'.repeat(55);
const card={public_id:CARD,wallet_address:ADDRESS,network:'testnet',issued_at:'2026-12-10T18:00:00Z'};

function setup({guest=false}={}) {
  const app={innerHTML:''}, qrCodes=[], listeners={};
  const toast={textContent:'',classList:{add(){},remove(){}}};
  const holder={replaceChildren(){}};
  const client={
    auth:{async getUser(){return {data:{user:{id:'qa-user',email:'qa@example.com'}},error:null};},onAuthStateChange(){return {data:{subscription:{unsubscribe(){}}}};}},
    from(table) {
      if(table==='ayn_virtual_cards')return {select(){return {eq(){return {maybeSingle:async()=>({data:card,error:null})};}};}};
      const data=table==='ayn_wallets'?[{public_key:ADDRESS}]:[];
      return {select(){return {eq(){return {order(){return {limit:async()=>({data,error:null})};},limit:async()=>({data,error:null})};}};}};
    }
  };
  const loc={hash:guest?'#/explore/receive':'#/app/receive',origin:'https://aynqora.vercel.app',pathname:'/'};
  function QRCode(_element,options){qrCodes.push(options.text);}
  QRCode.CorrectLevel={M:0};
  globalThis.document={
    activeElement:{isConnected:false},
    body:{classList:{toggle(){}}},
    querySelector(selector){
      if(selector==='#app')return app;
      if(selector==='#toast')return toast;
      if(['#receive-qr','#ayn-virtual-card-qr','#request-qr'].includes(selector))return app.innerHTML.includes('id="'+selector.slice(1)+'"')?holder:null;
      return null;
    },
    addEventListener(name,handler){listeners[name]=handler;}
  };
  globalThis.location=loc;
  globalThis.window={
    AYNQORA_CONFIG:guest?{}:{supabaseUrl:'https://example.supabase.co',supabasePublishableKey:'sb_publishable_abcdefghijklmnopqrstuvwxyz'},
    supabase:guest?undefined:{createClient(){return client;}},
    QRCode,location:loc,scrollTo(){},addEventListener(name,fn){listeners[name]=fn;}
  };
  const stored=JSON.stringify({address:ADDRESS,requests:[],business:null});
  globalThis.localStorage={getItem(k){return guest&&k==='aynqora.testnet.workspace.v1'?stored:null;},setItem(){},removeItem(){}};
  globalThis.fetch=async url=>({status:200,ok:true,json:async()=>String(url).includes('/payments')?{_embedded:{records:[]}}:{balances:[{asset_type:'native',balance:'20'}]}});
  return {app,qrCodes,listeners,loc};
}

test('signed-in receive view auto-renders card QR, displays brand mark and quick cobro',async()=>{
  const {app,qrCodes,listeners,loc}=setup();
  await import('../src/app.js?autoCardReceive='+Date.now());
  await new Promise(resolve=>setTimeout(resolve,50));
  assert.match(app.innerHTML,/Recibir con QR/);
  assert.match(app.innerHTML,/id="receive-qr"/);
  assert.match(app.innerHTML,/id="quick-receive-form"/);
  assert.match(app.innerHTML,/data-action="download-qr"/);
  assert.match(app.innerHTML,/data-action="share-qr"/);
  assert.ok(qrCodes.includes('https://aynqora.vercel.app/#/pay/'+CARD));
  loc.hash='#/app/card';listeners.hashchange();
  assert.match(app.innerHTML,/class="ayn-card-brand-mark" src="\.\/assets\/aynqora-original-mark\.png"/);
  assert.match(app.innerHTML,/data-action="download-qr"/);
  assert.doesNotMatch(app.innerHTML,/how-num.*01/);
  loc.hash='#/app/scan';listeners.hashchange();
  assert.match(app.innerHTML,/Pagar con QR/);
  assert.match(app.innerHTML,/qr-import-form/);
  let submitted=0;
  listeners.change({target:{id:'qr-file',files:[{name:'code.png'}],form:{requestSubmit(){submitted++;}}}});
  assert.equal(submitted,1);
});

test('guest wallet receives an auto-generated QR without requiring a card',async()=>{
  const {app,qrCodes,loc,listeners}=setup({guest:true});
  await import('../src/app.js?autoGuestReceive='+Date.now());
  await new Promise(resolve=>setTimeout(resolve,50));
  assert.match(app.innerHTML,/Recibir con QR/);
  assert.match(app.innerHTML,/id="receive-qr"/);
  assert.match(app.innerHTML,/quick-receive-form/);
  assert.ok(qrCodes.includes('https://aynqora.vercel.app/#/pay-wallet/'+ADDRESS));
  loc.hash='#/pay-wallet/'+ADDRESS;listeners.hashchange();
  assert.match(app.innerHTML,/wallet-payment-form/);
  assert.match(app.innerHTML,new RegExp(ADDRESS));
});
