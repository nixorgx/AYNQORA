import test from 'node:test';
import assert from 'node:assert/strict';
const ID='AYN-A1B2C3D4E5F60718293A',ADDRESS='G'+'A'.repeat(55),SOURCE='G'+'B'.repeat(55),OTHER='G'+'C'.repeat(55);
const PHOTO=Buffer.from('RIFF0000WEBPVP8 ','ascii').toString('base64');
const card={public_id:ID,wallet_address:ADDRESS,network:'testnet'};
const id='11111111-1111-4111-8111-111111111111';
const flush=async()=>{for(let i=0;i<4;i++)await new Promise(resolve=>setImmediate(resolve));};
function setup({route='#/app/send',defer=false,shared=true,name='',profileName=''}={}){
 const listeners={},app={innerHTML:''},toast={textContent:'',classList:{add(){},remove(){}}},logs=[];
 const input={value:ID};let finishPhoto;const profileWrites=[];
 const client={
  auth:{async getUser(){return {data:{user:{id,email:'payer@example.invalid'}},error:null};},onAuthStateChange(){return {data:{subscription:{unsubscribe(){}}}};}},
  from(table){
    return {select(){return this;},eq(){return this;},order(){return this;},async limit(){return {data:table==='ayn_wallets'?[{public_key:SOURCE}]:[],error:null};},
      async maybeSingle(){return {data:table==='ayn_recipient_photo_preferences'?{share_with_payers:false,public_name:profileName}:null,error:null};},async upsert(value){assert.equal(table,'ayn_recipient_photo_preferences');profileWrites.push(value);return {error:null};}};
  },
  async rpc(name,params){assert.equal(name,'resolve_ayn_virtual_card');return {data:params.p_public_id===ID?[card]:[],error:null};},
  functions:{async invoke(functionName,params){assert.equal(functionName,'recipient-photo');logs.push(params.body);const result={data:shared||name?{card_id:ID,wallet_address:ADDRESS,photo:shared?PHOTO:null,...(name?{public_name:name}:{})}:{photo:null},error:null};if(defer)return new Promise(resolve=>{finishPhoto=()=>resolve(result);});return result;}}
 };
 globalThis.document={body:{classList:{toggle(){}}},documentElement:{},querySelector(q){return q==='#app'?app:q==='#toast'?toast:q==='#send-card-id'?input:null;},addEventListener(name,fn){listeners[name]=fn;}};
 globalThis.location={hash:route,origin:'https://aynqora.vercel.app',pathname:'/'};
 globalThis.window={AYNQORA_CONFIG:{supabaseUrl:'https://project.supabase.co',supabasePublishableKey:'sb_publishable_abcdefghijklmnopqrstuvwxyz'},supabase:{createClient(){return client;}},location:globalThis.location,scrollTo(){},addEventListener(name,fn){listeners[name]=fn;}};
 globalThis.localStorage={getItem(){return null;},setItem(){},removeItem(){}};
 globalThis.fetch=async()=>({status:200,ok:true,json:async()=>({balances:[{asset_type:'native',balance:'25'}]})});
 const click=async action=>{const node={dataset:{action}};return listeners.click({target:{closest:s=>s==='[data-action]'?node:null}});};
 const change=(field,value)=>listeners.input({target:{id:field,value}});
 const rerender=()=>listeners.change({target:{id:'language-select',value:'es'}});
 const submit=async(form,values)=>{const saved=globalThis.FormData;globalThis.FormData=class{get(key){return values[key]??null;}};try{await listeners.submit({target:{id:form},preventDefault(){}});}finally{globalThis.FormData=saved;}};
 return {app,listeners,logs,profileWrites,click,change,rerender,submit,finish:()=>finishPhoto?.()};
}
test('recipient photo appears on ID lookup and remains in the transfer review',async()=>{
 const f=setup();
 await import('../src/app.js?recipient=lookup');await flush();
 await f.click('resolve-send-card');await flush();
 assert.deepEqual(f.logs,[{card_id:ID,wallet_address:ADDRESS}]);
 assert.match(f.app.innerHTML,/Perfil AYNQORA encontrado/);
 assert.match(f.app.innerHTML,/alt="Foto de perfil del destinatario"/);
 await f.submit('send-form',{destination:ADDRESS,amount:'10',memo:''});await flush();
 const review=f.app.innerHTML.slice(f.app.innerHTML.indexOf('class="transfer-review"'));
 assert.match(review,/Foto de perfil del destinatario/);assert.match(review,/Firmar y enviar con tu billetera/);
 f.change('send-dest',OTHER);f.rerender();
 assert.doesNotMatch(f.app.innerHTML,/Foto de perfil del destinatario/);
 assert.doesNotMatch(f.app.innerHTML,/class="transfer-review"/);
});
test('a stale photo response cannot label a different destination',async()=>{
 const f=setup({defer:true});
 await import('../src/app.js?recipient=late');await flush();
 await f.click('resolve-send-card');await flush();
 assert.equal(f.logs.length,1);
 f.change('send-dest',OTHER);f.finish();await flush();f.rerender();
 assert.doesNotMatch(f.app.innerHTML,/Foto de perfil del destinatario/);
 assert.doesNotMatch(f.app.innerHTML,/Perfil AYNQORA encontrado/);
});
test('card QR page resolves a recipient and carries the photo into send',async()=>{
 const f=setup({route:'#/pay/'+ID});
 await import('../src/app.js?recipient=qr');await flush();
 assert.match(f.app.innerHTML,/Foto de perfil del destinatario/);
 await f.submit('card-payment-form',{amount:'10'});f.listeners.hashchange();await flush();
 assert.equal(globalThis.location.hash,'#/app/send');
 assert.match(f.app.innerHTML,/Foto de perfil del destinatario/);
 assert.match(f.app.innerHTML,/id="send-amount"[^>]*value="10"/);
});
test('private recipient still has a usable payment form without a photo',async()=>{
 const f=setup({shared:false});
 await import('../src/app.js?recipient=private');await flush();await f.click('resolve-send-card');await flush();
 assert.match(f.app.innerHTML,/Perfil AYNQORA encontrado/);
 assert.doesNotMatch(f.app.innerHTML,/Foto de perfil del destinatario/);
 assert.match(f.app.innerHTML,/id="send-dest"[^>]*value="G[A-Z2-7]{55}"/);
 await f.submit('send-form',{destination:ADDRESS,amount:'10',memo:''});await flush();
 assert.match(f.app.innerHTML,/Firmar y enviar con tu billetera/);
});

test('profile settings are separate from the financial summary and persist the explicit name',async()=>{
 const f=setup({route:'#/app/overview',profileName:'Nico'});
 await import('../src/app.js?profile=separate');await flush();
 assert.doesNotMatch(f.app.innerHTML,/id="profile-photo-input"/);
 assert.doesNotMatch(f.app.innerHTML,/payer@example.invalid/);
 assert.match(f.app.innerHTML,/href="#\/app\/profile"/);
 f.listeners.hashchange();globalThis.location.hash='#/app/profile';f.listeners.hashchange();await flush();
 assert.match(f.app.innerHTML,/id="profile-photo-input"/);
 assert.match(f.app.innerHTML,/id="avatar-sharing"/);
 assert.match(f.app.innerHTML,/id="profile-public-name"[^>]*value="Nico"/);
 assert.match(f.app.innerHTML,/payer@example.invalid/);
 await f.submit('profile-name-form',{publicName:'Nuevo nombre'});await flush();
 assert.deepEqual(f.profileWrites,[{user_id:id,public_name:'Nuevo nombre'}]);
 assert.match(f.app.innerHTML,/id="profile-public-name"[^>]*value="Nuevo nombre"/);
 globalThis.location.hash='#/app/overview';f.listeners.hashchange();
 assert.doesNotMatch(f.app.innerHTML,/id="profile-photo-input"/);
});
test('public name appears in the reviewed recipient profile without requiring photo visibility',async()=>{
 const f=setup({shared:false,name:'Nico'});
 await import('../src/app.js?profile=recipient-name');await flush();await f.click('resolve-send-card');await flush();
 assert.match(f.app.innerHTML,/class="recipient-public-name" translate="no">Nico/);
 assert.doesNotMatch(f.app.innerHTML,/Foto de perfil del destinatario/);
 await f.submit('send-form',{destination:ADDRESS,amount:'10',memo:''});await flush();
 const review=f.app.innerHTML.slice(f.app.innerHTML.indexOf('class="transfer-review"'));
 assert.match(review,/class="recipient-public-name" translate="no">Nico/);
 f.change('send-dest',OTHER);f.rerender();assert.doesNotMatch(f.app.innerHTML,/class="recipient-public-name"/);
});
