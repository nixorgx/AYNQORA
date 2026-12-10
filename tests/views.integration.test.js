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
  assert.match(app.innerHTML,/Resumen financiero|Hola, test/);
  assert.match(app.innerHTML,/Cobrar/);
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
  assert.match(app.innerHTML,/Stellar Testnet · acceso público./);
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
