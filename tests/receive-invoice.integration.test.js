import test from 'node:test';
import assert from 'node:assert/strict';
const ADDRESS='G'+'A'.repeat(55);

test('one-step receiving generates a unique SEP-7 QR and leaves payment pending',async()=>{
  const originalFormData=globalThis.FormData;
  const events={}, app={innerHTML:''}, logs=[],store=new Map();
  const toast={textContent:'',classList:{add(){},remove(){}}};
  const qrRoot={replaceChildren(){}};
  store.set('aynqora.testnet.workspace.v1',JSON.stringify({address:ADDRESS,requests:[],business:null}));
  function QRCode(_el,options){logs.push(options.text);}
  QRCode.CorrectLevel={M:0};
  const loc={hash:'#/explore/receive',origin:'https://aynqora.vercel.app',pathname:'/'};
  globalThis.location=loc;
  globalThis.document={
    activeElement:{isConnected:false},
    body:{classList:{toggle(){}}},
    querySelector(selector){
      if(selector==='#app')return app;
      if(selector==='#toast')return toast;
      if(selector==='#receive-qr'&&app.innerHTML.includes('id="receive-qr"'))return qrRoot;
      if(selector==='#request-qr'&&app.innerHTML.includes('id="request-qr"'))return qrRoot;
      return null;
    },
    addEventListener(key,fn){events[key]=fn;}
  };
  globalThis.window={AYNQORA_CONFIG:{},QRCode,location:loc,scrollTo(){},addEventListener(k,fn){events[k]=fn;}};
  globalThis.localStorage={getItem(k){return store.get(k)??null;},setItem(k,v){store.set(k,v);},removeItem(k){store.delete(k);}};
  globalThis.fetch=async url=>({status:200,ok:true,json:async()=>String(url).includes('/payments')?{_embedded:{records:[]}}:{balances:[{asset_type:'native',balance:'100'}]}});
  globalThis.FormData=class{constructor(form){this.form=form;}get(key){return {amount:'5.50',concept:'Prueba de cobro'}[key]??null;}};
  try{
    await import('../src/app.js?realQuickReceive='+Date.now());
    await new Promise(resolve=>setTimeout(resolve,40));
    assert.match(app.innerHTML,/id="quick-receive-form"/);
    await events.submit({target:{id:'quick-receive-form'},preventDefault(){}});
    const saved=JSON.parse(store.get('aynqora.testnet.workspace.v1'));
    assert.equal(saved.requests.length,1);
    assert.equal(saved.requests[0].amount,'5.50');
    assert.equal(saved.requests[0].status,'pending');
    assert.equal(saved.requests[0].concept,'Prueba de cobro');
    assert.match(app.innerHTML,/id="request-qr"/);
    assert.match(app.innerHTML,/Pendiente de verificar/);
    assert.ok(logs.some(t=>t.startsWith('web+stellar:pay?')&&t.includes('amount=5.50')&&t.includes('memo=')));
    assert.match(app.innerHTML,/data-action="download-qr"/);
    assert.match(app.innerHTML,/data-action="share-qr"/);
  }finally{globalThis.FormData=originalFormData;}
});
