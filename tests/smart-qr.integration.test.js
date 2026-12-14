import test from 'node:test';
import assert from 'node:assert/strict';
import {sampleMerchantQr} from '../src/smart-qr.js';
import {calculateQuote} from '../api/smart-quote.js';
import {makePaymentUri} from '../src/utils.js';
function fixture(){
 const listeners={},app={innerHTML:''},toast={textContent:'',classList:{add(){},remove(){}}},requests=[];
 globalThis.document={documentElement:{},body:{classList:{toggle(){}}},querySelector:q=>q==='#app'?app:q==='#toast'?toast:null,addEventListener:(n,f)=>{listeners[n]=f;}};
 globalThis.location={hash:'#/explore/scan',origin:'https://aynqora.vercel.app',pathname:'/'};
 globalThis.window={AYNQORA_CONFIG:{},location:globalThis.location,scrollTo(){},addEventListener:(n,f)=>{listeners[n]=f;}};
 globalThis.localStorage={getItem:()=>null,setItem(){},removeItem(){}};
 globalThis.fetch=async url=>{
   const u=new URL(url,location.origin);
   assert.equal(u.pathname,'/api/smart-quote');
   const args=Object.fromEntries(u.searchParams);
   requests.push(args);
   return {ok:true,json:async()=>calculateQuote(args)};
 };
 const submit=async(id,values)=>{const Saved=globalThis.FormData;globalThis.FormData=class{get(k){return values[k]??null;}};try{await listeners.submit({target:{id},preventDefault(){}});}finally{globalThis.FormData=Saved;}};
 const click=async(action,attrs={})=>listeners.click({target:{closest:s=>s==='[data-action]'?{dataset:{action,...attrs}}:null}});
 return {app,listeners,requests,submit,click};
}
test('scan page quotes a detected merchant QR, keeps it separate from payments and handles purchase and unsupported input',async()=>{
 const f=fixture();await import('../src/app.js?smart=integration');
 await new Promise(resolve=>setImmediate(resolve));
 await f.submit('qr-import-form',{uri:sampleMerchantQr()});
 assert.equal(f.requests.length,1);assert.equal(f.requests[0].amount,'50.00');
 assert.match(f.app.innerHTML,/AYNQORA DEMO/);assert.match(f.app.innerHTML,/25,00 XLM|25\.00 XLM/);
 assert.match(f.app.innerHTML,/Cotización simulada/);
 assert.doesNotMatch(f.app.innerHTML,/Firmar y enviar con Varial/);
 await f.click('smart-direction',{direction:'buy'});
 await f.submit('smart-quote-form',{amount:'10',mode:'sandbox'});
 assert.equal(f.requests[1].direction,'buy');
 assert.match(f.app.innerHTML,/XLM a recibir/);
 await f.submit('qr-import-form',{uri:'https://example.invalid/unknown'});
 assert.match(f.app.innerHTML,/Este formato QR todavía no es compatible/);
 assert.doesNotMatch(f.app.innerHTML,/id="smart-quote-result"/);
 assert.equal(f.requests.length,2);
 // Original Stellar flow still opens the normal transfer review rather than the fiat quote.
 const address='G'+'A'.repeat(55);
 await f.submit('qr-import-form',{uri:makePaymentUri({address,amount:'1'})});
 assert.equal(location.hash,'#/explore/send');
 assert.equal(f.requests.length,2);
});
