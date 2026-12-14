import test from 'node:test';
import assert from 'node:assert/strict';

function createDocument() {
  const app={innerHTML:''};
  const toast={textContent:'',classList:{add(){},remove(){}}};
  const listeners={};
  const doc={
    activeElement:{isConnected:false},
    body:{classList:{toggle(){}}},
    querySelector(selector){return selector==='#app'?app:selector==='#toast'?toast:null;},
    addEventListener(type,handler){listeners[type]=handler;},
  };
  return {doc,app,listeners};
}


test('public landing renders normally and a direct private URL displays login',async()=>{
  const {doc,app,listeners}=createDocument();
  globalThis.document=doc;
  globalThis.location={hash:'#/',origin:'http://127.0.0.1',pathname:'/'};
  globalThis.window={AYNQORA_CONFIG:{},location:globalThis.location,scrollTo(){},addEventListener(type,cb){listeners[type]=cb;}};
  globalThis.localStorage={getItem(){return null;},setItem(){},removeItem(){}};
  await import(`../src/app.js?unauth=${Date.now()}`);
  assert.match(app.innerHTML,/Tus pagos,/);
  assert.match(app.innerHTML,/Qué puedes hacer/);
  assert.match(app.innerHTML,/href="#\/terms"/);
  globalThis.location.hash='#/terms';listeners.hashchange();
  assert.match(app.innerHTML,/<h1>Términos y condiciones<\/h1>/);
  assert.match(app.innerHTML,/Los activos de Testnet no tienen valor monetario/);
  assert.match(app.innerHTML,/Billeteras y seguridad/);
  assert.match(app.innerHTML,/Datos personales y privacidad/);
  assert.doesNotMatch(app.innerHTML,/name="password"/);
  globalThis.location.hash='#/app/requests';
  listeners.hashchange();
  assert.match(app.innerHTML,/Bienvenido de nuevo/);
  assert.doesNotMatch(app.innerHTML,/Nueva solicitud/);
  assert.match(app.innerHTML,/El servicio de cuentas no está disponible/);
});

test('valid user unlocks private routes while preserving public landing',async()=>{
  const {doc,app,listeners}=createDocument();
  const user={id:'account-1',email:'test-user@example.com'};
  globalThis.document=doc;
  globalThis.location={hash:'#/app/overview',origin:'http://127.0.0.1',pathname:'/'};
  globalThis.window={
    AYNQORA_CONFIG:{supabaseUrl:'https://example-project.supabase.co',supabasePublishableKey:'sb_publishable_abcdefghijklmnopqrstuvwxyz'},
    supabase:{createClient(){return {auth:{
      async getUser(){return {data:{user},error:null};},
      onAuthStateChange(){return {data:{subscription:{unsubscribe(){}}}};},
    }};}},
    location:globalThis.location,
    scrollTo(){},
    addEventListener(type,callback){listeners[type]=callback;},
  };
  globalThis.localStorage={getItem(){return null;},setItem(){},removeItem(){}};
  await import(`../src/app.js?auth=${Date.now()}`);
  await new Promise(resolve=>setTimeout(resolve,20));
  assert.match(app.innerHTML,/<h1>Resumen<\/h1>/);
  assert.doesNotMatch(app.innerHTML,/Red conectada: Stellar Testnet/);
  assert.doesNotMatch(app.innerHTML,/test-user@example\.com/);
  assert.doesNotMatch(app.innerHTML,/id="profile-photo-input"/);
  assert.match(app.innerHTML,/Cobrar/);
  globalThis.location.hash='#/app/profile';
  listeners.hashchange();
  assert.match(app.innerHTML,/<h1>Mi perfil<\/h1>/);
  assert.match(app.innerHTML,/test-user@example\.com/);
  globalThis.location.hash='#/app/wallet';
  listeners.hashchange();
  assert.match(app.innerHTML,/Tu cuenta en Stellar/);
  globalThis.location.hash='#/';
  listeners.hashchange();
  assert.match(app.innerHTML,/Tus pagos,/);
});

test('demo opens without Supabase, exposes tools and does not unlock private pages',async()=>{
  const {doc,app,listeners}=createDocument();
  globalThis.document=doc;
  globalThis.location={hash:'#/demo/overview',origin:'http://127.0.0.1',pathname:'/'};
  globalThis.window={AYNQORA_CONFIG:{},location:globalThis.location,scrollTo(){},addEventListener(type,cb){listeners[type]=cb;}};
  globalThis.localStorage={getItem(){return null;},setItem(){},removeItem(){}};
  await import(`../src/app.js?demo=${Date.now()}`);
  await new Promise(resolve=>setTimeout(resolve,25));
  assert.doesNotMatch(app.innerHTML,/Red conectada: Stellar Testnet|Stellar Testnet · acceso público/);
  assert.match(app.innerHTML,/Stellar Testnet/);
  assert.match(app.innerHTML,/Cobrar/);
  assert.match(app.innerHTML,/#\/explore\/wallet/);
  assert.doesNotMatch(app.innerHTML,/El acceso aún no está habilitado/);
  globalThis.location.hash='#/demo/requests';listeners.hashchange();
  assert.match(app.innerHTML,/Nueva solicitud/);
  assert.match(app.innerHTML,/id="request-currency"[\s\S]*value="USD"[\s\S]*value="BOB"/);
  assert.doesNotMatch(app.innerHTML,/value="USD" disabled/);
  globalThis.location.hash='#/app/requests';listeners.hashchange();
  assert.match(app.innerHTML,/Bienvenido de nuevo/);
  assert.doesNotMatch(app.innerHTML,/Nueva solicitud/);
});

test('requests view shows expiry, marks expired ones and only watches live requests until leaving the view',async()=>{
  const {doc,app,listeners}=createDocument();
  const address=`G${'A'.repeat(55)}`;
  const base={address,amount:'5',assetCode:'XLM',assetIssuer:'',network:'testnet',status:'pending',hash:'',confirmedAt:''};
  const workspace={address,business:null,requests:[
    {...base,id:'live',memo:'AYN-LIVE',concept:'Cafe',createdAt:new Date(Date.now()-3600000).toISOString(),expiresAt:new Date(Date.now()+3*86400000+3600000).toISOString()},
    {...base,id:'old',memo:'AYN-OLD',concept:'Viejo',createdAt:new Date(Date.now()-9*86400000).toISOString(),expiresAt:new Date(Date.now()-86400000).toISOString()},
  ]};
  const sources=[];
  globalThis.EventSource=class{constructor(url){this.url=url;this.closed=false;sources.push(this);}close(){this.closed=true;}};
  globalThis.fetch=async()=>({ok:false,status:404,json:async()=>({})});
  globalThis.document=doc;
  globalThis.location={hash:'#/explore/requests',origin:'http://127.0.0.1',pathname:'/'};
  globalThis.window={AYNQORA_CONFIG:{},location:globalThis.location,scrollTo(){},addEventListener(type,cb){listeners[type]=cb;}};
  globalThis.localStorage={getItem(){return JSON.stringify(workspace);},setItem(){},removeItem(){}};
  try {
    await import(`../src/app.js?watch=${Date.now()}`);
    await new Promise(resolve=>setTimeout(resolve,40));
    assert.match(app.innerHTML,/Vence en 3 d/);
    assert.match(app.innerHTML,/tag expired">Vencida/);
    assert.equal(sources.length,1);
    assert.equal(sources[0].url,`https://horizon-testnet.stellar.org/accounts/${address}/payments?cursor=now`);
    globalThis.location.hash='#/explore/wallet';listeners.hashchange();
    assert.equal(sources[0].closed,true);
  } finally {delete globalThis.EventSource;delete globalThis.fetch;}
});

// ---- Cobrar (point of sale) and first-run guide ----
const POS_ADDRESS=`G${'A'.repeat(55)}`;
const POS_HASH='d'.repeat(64);
function makeStore(initial={}) {
  const values=new Map(Object.entries(initial));
  return {values,getItem:key=>values.has(key)?values.get(key):null,setItem:(key,value)=>values.set(key,String(value)),removeItem:key=>values.delete(key)};
}
const WORKSPACE_KEY='aynqora.testnet.workspace.v1';
const exploreStore=(extra={})=>makeStore({[WORKSPACE_KEY]:JSON.stringify({address:POS_ADDRESS,requests:[],business:null}),...extra});
function click(listeners,action,data={}) {
  const button={dataset:{action,...data}};
  return listeners.click({target:{closest:selector=>selector==='[data-action]'?button:null}});
}
const settle=(ms=30)=>new Promise(resolve=>setTimeout(resolve,ms));

test('Cobrar without a wallet explains what is missing and cannot generate a QR',async()=>{
  const {doc,app,listeners}=createDocument();
  globalThis.document=doc;
  globalThis.location={hash:'#/explore/charge',origin:'http://127.0.0.1',pathname:'/'};
  globalThis.window={AYNQORA_CONFIG:{},location:globalThis.location,scrollTo(){},addEventListener(type,cb){listeners[type]=cb;}};
  globalThis.localStorage=makeStore();
  await import(`../src/app.js?pos-empty=${Date.now()}`);
  await settle();
  assert.match(app.innerHTML,/<h1 id="pos-title">Cobrar<\/h1>/);
  assert.match(app.innerHTML,/Primero conecta tu billetera/);
  assert.match(app.innerHTML,/data-action="pos-generate" disabled/);
  assert.match(app.innerHTML,/role="group" aria-label="Teclado numérico"/);
});

test('Cobrar renders an accessible keypad, asset and currency choices, and a "Problemas con el pago" fold only after generating',async()=>{
  const {doc,app,listeners}=createDocument();
  globalThis.document=doc;
  globalThis.location={hash:'#/explore/charge',origin:'http://127.0.0.1',pathname:'/'};
  globalThis.window={AYNQORA_CONFIG:{},location:globalThis.location,scrollTo(){},addEventListener(type,cb){listeners[type]=cb;}};
  globalThis.localStorage=exploreStore();
  globalThis.fetch=async()=>({ok:false,status:404,json:async()=>({})});
  try {
    await import(`../src/app.js?pos-view=${Date.now()}`);
    await settle();
    for(const key of ['0','1','2','3','4','5','6','7','8','9','.','backspace'])assert.match(app.innerHTML,new RegExp(`data-action="pos-key" data-key="${key}"`));
    assert.match(app.innerHTML,/aria-label="Borrar el último dígito"/);
    assert.match(app.innerHTML,/aria-label="Punto decimal"/);
    assert.match(app.innerHTML,/name="pos-asset" value="XLM:" checked/);
    assert.match(app.innerHTML,/name="pos-asset" value="USDC:G/);
    assert.match(app.innerHTML,/name="pos-currency" value="USD"/);
    assert.match(app.innerHTML,/<output id="pos-amount"[^>]*>0<\/output>/);
    assert.doesNotMatch(app.innerHTML,/Problemas con el pago/);
    assert.doesNotMatch(app.innerHTML,/pos-hash/);
  } finally {delete globalThis.fetch;}
});

test('Cobrar generates a QR for a real request, waits through the watcher and confirms the payment',async()=>{
  const {doc,app,listeners}=createDocument();
  const sources=[];
  globalThis.EventSource=class{constructor(url){this.url=url;this.closed=false;sources.push(this);}close(){this.closed=true;}};
  const storage=exploreStore();
  let memo='';
  const horizon=url=>{
    if(url.endsWith(`/transactions/${POS_HASH}`))return {hash:POS_HASH,successful:true,memo_type:'text',memo,created_at:new Date().toISOString()};
    if(url.includes(`/transactions/${POS_HASH}/operations`))return {_embedded:{records:[{type:'payment',to:POS_ADDRESS,asset_type:'native',amount:'12.5'}]}};
    return null;
  };
  globalThis.fetch=async url=>{const body=horizon(String(url));return body?{ok:true,status:200,json:async()=>body}:{ok:false,status:404,json:async()=>({})};};
  globalThis.document=doc;
  globalThis.location={hash:'#/explore/charge',origin:'http://127.0.0.1',pathname:'/'};
  globalThis.window={AYNQORA_CONFIG:{},location:globalThis.location,scrollTo(){},addEventListener(type,cb){listeners[type]=cb;}};
  globalThis.localStorage=storage;
  try {
    await import(`../src/app.js?pos-flow=${Date.now()}`);
    await settle();
    for(const key of ['1','2','.','5'])await click(listeners,'pos-key',{key});
    await click(listeners,'pos-generate');
    await settle();

    const saved=JSON.parse(storage.values.get(WORKSPACE_KEY)).requests;
    assert.equal(saved.length,1);
    assert.equal(saved[0].amount,'12.5');
    assert.equal(saved[0].status,'pending');
    memo=saved[0].memo;
    assert.match(app.innerHTML,/id="pos-overlay" role="dialog" aria-modal="true"/);
    assert.match(app.innerHTML,/Esperando el pago/);
    assert.match(app.innerHTML,new RegExp(`Referencia</span> <strong>${memo}</strong>`));
    assert.match(app.innerHTML,/<details class="pos-help" id="pos-help" >\s*<summary>¿Problemas con el pago\?<\/summary>/);
    assert.match(app.innerHTML,/id="pos-hash-form"/);
    assert.equal(sources.length,1);
    assert.equal(sources[0].url,`https://horizon-testnet.stellar.org/accounts/${POS_ADDRESS}/payments?cursor=now`);

    sources[0].onmessage({data:JSON.stringify({type:'payment',id:'1',paging_token:'1',to:POS_ADDRESS,amount:'12.5',asset_type:'native',transaction_hash:POS_HASH})});
    await settle(80);
    assert.match(app.innerHTML,/pos-paid-title">¡Pago recibido!/);
    assert.match(app.innerHTML,/class="pos-paid-amount">12[.,]50 <span>XLM/);
    assert.match(app.innerHTML,/data-action="pos-new"/);
    assert.equal(JSON.parse(storage.values.get(WORKSPACE_KEY)).requests[0].status,'paid');

    await click(listeners,'pos-new');
    assert.doesNotMatch(app.innerHTML,/pos-overlay/);
    assert.match(app.innerHTML,/<output id="pos-amount"[^>]*>0<\/output>/);
  } finally {delete globalThis.EventSource;delete globalThis.fetch;}
});

test('Cobrar rejects an invalid manual hash from the fold and keeps waiting',async()=>{
  const {doc,app,listeners}=createDocument();
  const sources=[];
  globalThis.EventSource=class{constructor(){this.closed=false;sources.push(this);}close(){this.closed=true;}};
  globalThis.fetch=async()=>({ok:false,status:404,json:async()=>({})});
  globalThis.document=doc;
  globalThis.location={hash:'#/explore/charge',origin:'http://127.0.0.1',pathname:'/'};
  globalThis.window={AYNQORA_CONFIG:{},location:globalThis.location,scrollTo(){},addEventListener(type,cb){listeners[type]=cb;}};
  globalThis.localStorage=exploreStore();
  try {
    await import(`../src/app.js?pos-hash=${Date.now()}`);
    await settle();
    await click(listeners,'pos-key',{key:'4'});
    await click(listeners,'pos-generate');
    await settle();
    assert.match(app.innerHTML,/pos-waiting-screen/);
    const form={id:'pos-hash-form'};
    const originalFormData=globalThis.FormData;
    globalThis.FormData=class{get(name){return name==='hash'?'abc':null;}};
    try {await listeners.submit({target:form,preventDefault(){}});} finally {globalThis.FormData=originalFormData;}
    assert.match(app.innerHTML,/pos-waiting-screen/);
    await click(listeners,'pos-cancel');
    assert.doesNotMatch(app.innerHTML,/pos-overlay/);
    globalThis.location.hash='#/explore/wallet';listeners.hashchange();
    assert.equal(sources.length,1);
    assert.equal(sources[0].closed,true);
  } finally {delete globalThis.EventSource;delete globalThis.fetch;}
});

test('explore overview shows the 3-step guide derived from state; skipping persists per scope and it can be reopened',async()=>{
  const {doc,app,listeners}=createDocument();
  globalThis.fetch=async()=>({ok:false,status:404,json:async()=>({})});
  const storage=exploreStore();
  globalThis.document=doc;
  globalThis.location={hash:'#/explore/overview',origin:'http://127.0.0.1',pathname:'/'};
  globalThis.window={AYNQORA_CONFIG:{},location:globalThis.location,scrollTo(){},addEventListener(type,cb){listeners[type]=cb;}};
  globalThis.localStorage=storage;
  try {
    await import(`../src/app.js?guide=${Date.now()}`);
    await settle();
    assert.match(app.innerHTML,/Prepara tu primer cobro en 3 pasos/);
    assert.match(app.innerHTML,/1 de 3 pasos/);
    assert.match(app.innerHTML,/ob-step is-done/);
    assert.match(app.innerHTML,/ob-step is-current" aria-current="step"/);
    assert.match(app.innerHTML,/En el modo de exploración no hace falta verificar la propiedad/);
    assert.doesNotMatch(app.innerHTML,/data-action="verify-ownership"/);
    assert.match(app.innerHTML,/Abrir Friendbot/);
    assert.match(app.innerHTML,/#\/explore\/charge/);

    await click(listeners,'onboarding-dismiss');
    assert.doesNotMatch(app.innerHTML,/Prepara tu primer cobro en 3 pasos/);
    assert.match(app.innerHTML,/data-action="onboarding-open"/);
    assert.deepEqual(JSON.parse(storage.values.get('aynqora.onboarding.v1:explore')),{dismissed:true,completed:false});

    await click(listeners,'onboarding-open');
    assert.match(app.innerHTML,/Prepara tu primer cobro en 3 pasos/);
  } finally {delete globalThis.fetch;}
});

test('private panel requires ownership verification in step 1 and namespaces the guide choice per user',async()=>{
  const {doc,app,listeners}=createDocument();
  const user={id:'account-7',email:'merchant@example.com'};
  const tables={ayn_wallets:[{public_key:POS_ADDRESS,verified_at:null}]};
  const query=table=>{const q={select(){return q;},eq(){return q;},order(){return q;},limit(){return Promise.resolve({data:tables[table]||[],error:null});}};return q;};
  const storage=makeStore();
  globalThis.fetch=async()=>({ok:false,status:404,json:async()=>({})});
  globalThis.document=doc;
  globalThis.location={hash:'#/app/overview',origin:'http://127.0.0.1',pathname:'/'};
  globalThis.window={
    AYNQORA_CONFIG:{supabaseUrl:'https://example-project.supabase.co',supabasePublishableKey:'sb_publishable_abcdefghijklmnopqrstuvwxyz'},
    supabase:{createClient(){return {from:query,auth:{
      async getUser(){return {data:{user},error:null};},
      onAuthStateChange(){return {data:{subscription:{unsubscribe(){}}}};},
    }};}},
    location:globalThis.location,scrollTo(){},addEventListener(type,cb){listeners[type]=cb;},
  };
  globalThis.localStorage=storage;
  try {
    await import(`../src/app.js?guide-private=${Date.now()}`);
    await settle(60);
    assert.match(app.innerHTML,/Prepara tu primer cobro en 3 pasos/);
    assert.match(app.innerHTML,/0 de 3 pasos/);
    assert.match(app.innerHTML,/Conecta y verifica tu billetera/);
    assert.match(app.innerHTML,/data-action="verify-ownership"/);
    assert.doesNotMatch(app.innerHTML,/Abrir Friendbot/);
    await click(listeners,'onboarding-dismiss');
    assert.deepEqual([...storage.values.keys()].filter(key=>key.startsWith('aynqora.onboarding')),['aynqora.onboarding.v1:user:account-7']);
  } finally {delete globalThis.fetch;}
});

test('the TESTNET badge is permanent in the header, for visitors and signed-in views alike',async()=>{
  const {doc,app,listeners}=createDocument();
  globalThis.document=doc;
  globalThis.location={hash:'#/',origin:'http://127.0.0.1',pathname:'/'};
  globalThis.window={AYNQORA_CONFIG:{},location:globalThis.location,scrollTo(){},addEventListener(type,cb){listeners[type]=cb;}};
  globalThis.localStorage=makeStore();
  await import(`../src/app.js?badge=${Date.now()}`);
  for(const hash of ['#/','#/login','#/explore/overview','#/explore/charge']) {
    globalThis.location.hash=hash;listeners.hashchange();
    assert.match(app.innerHTML,/class="site-header"[\s\S]*class="testnet-badge"[\s\S]*TESTNET[\s\S]*Estás en Stellar Testnet: los activos no tienen valor monetario\./,hash);
  }
});
