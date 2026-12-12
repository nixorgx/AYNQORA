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
  globalThis.location.hash='#/app/requests';listeners.hashchange();
  assert.match(app.innerHTML,/Bienvenido de nuevo/);
  assert.doesNotMatch(app.innerHTML,/Nueva solicitud/);
});
