import test from 'node:test';
import assert from 'node:assert/strict';
import { createAuthService } from '../src/auth.js';
import { getLanguage,setLanguage,i18n,LOCALES,localeOptions,applyLanguage } from '../src/locale.js';
import { readQrFromSource } from '../src/qr-reader.js';
import { fetchMainnetAccountSnapshot } from '../src/stellar.js';
const PUB='G'+'A'.repeat(55);
const config={supabaseUrl:'https://example.supabase.co',supabasePublishableKey:'sb_publishable_abcdefghijklmnopqrstuvwxyz'};

test('Google OAuth starts with trusted callback and never requires Google secret in the browser',async()=>{
  const calls=[];
  const sdk={createClient(){return {auth:{async signInWithOAuth(p){calls.push(p);return {data:{url:'https://accounts.google.com/'},error:null}}}}}};
  const old=globalThis.location;globalThis.location={origin:'https://aynqora.vercel.app',pathname:'/'};
  try{
    const auth=createAuthService(config,sdk);
    await auth.signInWithGoogle();
    assert.deepEqual(calls[0],{provider:'google',options:{redirectTo:'https://aynqora.vercel.app/?auth=google',queryParams:{prompt:'select_account'}}});
    assert.deepEqual(Object.keys(config).sort(),['supabasePublishableKey','supabaseUrl']);
  } finally {globalThis.location=old;}
});

test('four product locales exist and switching persists without network requests',()=>{
  assert.deepEqual(LOCALES,['es','en','pt','fr']);
  const state=new Map();const store={getItem:k=>state.get(k),setItem:(k,v)=>state.set(k,v)};
  assert.equal(setLanguage('pt',store),'pt');
  assert.equal(getLanguage(store),'pt');
  assert.equal(i18n('Iniciar sesión','en'),'Sign in');
  assert.equal(i18n('Iniciar sesión','fr'),'Connexion');
  assert.match(localeOptions('pt'),/Português/);
  assert.equal(setLanguage('xx',store),'es');
});

test('language engine translates UI text and attributes in place',()=>{
  const textNode={nodeValue:'Iniciar sesión',parentElement:{tagName:'BUTTON'}};
  const el={attrs:{placeholder:'Correo electrónico'},getAttribute(k){return this.attrs[k]},setAttribute(k,v){this.attrs[k]=v}};
  const old=globalThis.document;
  globalThis.document={documentElement:{lang:'es'},createTreeWalker:()=>({nextNode:(()=>{let done=false;return()=>done?null:(done=true,textNode)})()})};
  try {
    applyLanguage({querySelectorAll:()=>[el]},'fr');
    assert.equal(textNode.nodeValue,'Connexion');
    assert.equal(el.attrs.placeholder,'Adresse e-mail');
    assert.equal(globalThis.document.documentElement.lang,'fr');
  } finally {globalThis.document=old;}
});

test('QR camera fallback decodes locally using jsQR when native detector is absent',async()=>{
  const source={width:1600,height:600};
  const canvas={getContext:()=>({drawImage(){},getImageData:()=>({data:new Uint8ClampedArray(100)})})};
  const doc={createElement:()=>canvas};let dimensions=[];
  const content=await readQrFromSource(source,{document:doc,jsQR:(_pixels,w,h)=>{dimensions=[w,h];return {data:'web+stellar:pay?address=abc'}}});
  assert.equal(content,'web+stellar:pay?address=abc');
  assert.deepEqual(dimensions,[1024,384]);
});

test('QR reader prefers native BarcodeDetector when available',async()=>{
  class Detector{ async detect(){return [{rawValue:'web+stellar:pay?good=1'}]}};
  const result=await readQrFromSource({}, {BarcodeDetector:Detector, jsQR:()=>{throw Error('should not run')}});
  assert.equal(result,'web+stellar:pay?good=1');
});

test('Stellar Mainnet account inquiry is read-only and never signs',async()=>{
  let calls=[];
  const result=await fetchMainnetAccountSnapshot(PUB,async (url,options)=>{
    calls.push({url,method:options.method||'GET'});
    return {status:200,ok:true,json:async()=>({balances:[{asset_type:'native',balance:'213.0300000'}]})};
  });
  assert.deepEqual(calls,[{url:`https://horizon.stellar.org/accounts/${PUB}`,method:'GET'}]);
  assert.equal(result.balances[0].amount,'213.0300000');
  assert.equal(result.network,'public');
});
