import test from 'node:test';
import assert from 'node:assert/strict';
import { createVirtualCardService, WALLET_NOT_VERIFIED } from '../src/virtual-card.js';
import { i18n, errorMessage, LOCALES } from '../src/locale.js';

const CARD_ID='AYN-'+'A1B2C3D4E5F60718293A';
const ADDRESS='G'+'A'.repeat(55);
const ROW={public_id:CARD_ID,wallet_address:ADDRESS,network:'testnet',issued_at:'2026-12-10T18:00:00Z',theme:'original'};
const settle=(ms=50)=>new Promise(resolve=>setTimeout(resolve,ms));

function fixture({verified,hash='#/app/card',language=null,insertError=null}) {
  const state={inserts:0};
  const listeners={},app={innerHTML:''};
  const toast={textContent:'',classList:{add(){},remove(){}}};
  let issued=null;
  const chain=()=>({eq(){return this;},order(){return this;},limit:async()=>({data:[],error:null})});
  const client={
    auth:{
      async getUser(){return {data:{user:{id:'account-verified-card',email:'client@example.com'}},error:null};},
      onAuthStateChange(){return {data:{subscription:{unsubscribe(){}}}};}
    },
    from(table){
      if(table==='ayn_virtual_cards')return {
        select(){return {eq(){return {maybeSingle:async()=>({data:issued,error:null})};}};},
        insert(){
          state.inserts++;
          if(insertError)return {select(){return {single:async()=>({data:null,error:insertError})};}};
          issued=ROW;
          return {select(){return {single:async()=>({data:ROW,error:null})};}};
        }
      };
      if(table==='ayn_wallets'){
        const rows={data:[{public_key:ADDRESS,verified_at:verified?'2026-12-10T17:00:00Z':null}],error:null};
        return {select(){return {eq(){return {order(){return {limit:async()=>rows};}};}};}};
      }
      return {select:()=>chain()};
    },
    rpc:async()=>({data:[],error:null})
  };
  globalThis.document={
    activeElement:{isConnected:false},body:{classList:{toggle(){}}},
    querySelector(selector){return selector==='#app'?app:selector==='#toast'?toast:null;},
    addEventListener(type,handler){listeners[type]=handler;}
  };
  globalThis.location={hash,origin:'https://aynqora.vercel.app',pathname:'/'};
  globalThis.window={
    AYNQORA_CONFIG:{supabaseUrl:'https://valid-project.supabase.co',supabasePublishableKey:'sb_publishable_abcdefghijklmnopqrstuvwxyz'},
    supabase:{createClient(){return client;}},
    location:globalThis.location,scrollTo(){},addEventListener(type,fn){listeners[type]=fn;}
  };
  globalThis.localStorage={getItem:key=>key==='aynqora_language'?language:null,setItem(){},removeItem(){}};
  globalThis.fetch=async()=>({status:200,ok:true,json:async()=>({balances:[{asset_type:'native',balance:'25'}]})});
  globalThis.confirm=()=>true;
  const clickIssue=()=>listeners.click({target:{closest:selector=>selector==='[data-action]'?{dataset:{action:'issue-virtual-card'}}:null}});
  return {app,toast,state,clickIssue};
}

test('signed-in user with an unverified wallet is not offered the card and is sent to verify ownership',async()=>{
  const f=fixture({verified:false});
  await import('../src/app.js?cardUnverified='+Date.now());
  await settle();
  assert.doesNotMatch(f.app.innerHTML,/data-action="issue-virtual-card"/);
  assert.doesNotMatch(f.app.innerHTML,/OBTENER TARJETA VIRTUAL/);
  assert.match(f.app.innerHTML,/data-card-needs-verification/);
  assert.match(f.app.innerHTML,/href="#\/app\/wallet"[^>]*>[^<]*<svg[\s\S]*?Verificar propiedad/);
  assert.match(f.app.innerHTML,new RegExp(ADDRESS));
});

test('a forged issue click with an unverified wallet never reaches the database and warns the user',async()=>{
  const f=fixture({verified:false});
  await import('../src/app.js?cardUnverifiedClick='+Date.now());
  await settle();
  await f.clickIssue();
  assert.equal(f.state.inserts,0);
  assert.equal(f.toast.textContent,'Verifica la propiedad de tu billetera antes de emitir la tarjeta.');
});

test('every text shown by the unverified-wallet notice is translated in en, pt and fr',()=>{
  const texts=['Para emitir tu tarjeta primero debes demostrar que controlas esta billetera con una firma. Vincularla no basta.','Dirección pendiente de verificar','Verificar propiedad','Billetera verificada. El número y el destino quedarán fijos tras la emisión.'];
  for(const text of texts)for(const locale of ['en','pt','fr'])assert.notEqual(i18n(text,locale),text,`${locale}: ${text}`);
  assert.equal(i18n(texts[0],'en'),'To issue your card you must first prove you control this wallet with a signature. Linking it is not enough.');
});

test('signed-in user with a verified wallet can issue the card',async()=>{
  const f=fixture({verified:true});
  await import('../src/app.js?cardVerified='+Date.now());
  await settle();
  assert.match(f.app.innerHTML,/data-action="issue-virtual-card"/);
  assert.doesNotMatch(f.app.innerHTML,/data-card-needs-verification/);
  await f.clickIssue();
  assert.equal(f.state.inserts,1);
  assert.match(f.app.innerHTML,/AYN A1B2/);
});

test('a server rejection of the issue policy shows the translated verification message',async()=>{
  const f=fixture({verified:true,insertError:{code:'42501',message:'new row violates row-level security policy for table "ayn_virtual_cards"'}});
  await import('../src/app.js?cardRlsRejected='+Date.now());
  await settle();
  await f.clickIssue();
  assert.equal(f.state.inserts,1);
  assert.match(f.app.innerHTML,/Verifica la propiedad de tu billetera antes de emitir la tarjeta\./);
  assert.doesNotMatch(f.app.innerHTML,/row-level security/);
});

test('explore mode keeps the sign-in prompt and is not subject to wallet verification',async()=>{
  const f=fixture({verified:false,hash:'#/explore/card'});
  await import('../src/app.js?cardExplore='+Date.now());
  await settle();
  assert.match(f.app.innerHTML,/Inicia sesión para obtener una tarjeta virtual permanente/);
  assert.doesNotMatch(f.app.innerHTML,/data-card-needs-verification/);
  assert.doesNotMatch(f.app.innerHTML,/data-action="issue-virtual-card"/);
});

test('the card service maps an RLS rejection to the verification message and keeps other errors',async()=>{
  const failWith=error=>createVirtualCardService({client:{from:()=>({insert:()=>({select:()=>({single:async()=>({data:null,error})})})})}}).issueCard('user-one',ADDRESS);
  await assert.rejects(failWith({code:'42501',message:'permission denied'}),{message:WALLET_NOT_VERIFIED});
  await assert.rejects(failWith({code:'42000',message:'new row violates row-level security policy'}),{message:WALLET_NOT_VERIFIED});
  await assert.rejects(failWith({code:'XX000',message:'boom'}),{message:'boom'});
});

test('the verification message is translated in every locale and survives errorMessage',()=>{
  assert.equal(errorMessage(new Error(WALLET_NOT_VERIFIED),'No se pudo emitir la tarjeta.'),WALLET_NOT_VERIFIED);
  for(const locale of LOCALES.filter(l=>l!=='es')){
    assert.notEqual(i18n(WALLET_NOT_VERIFIED,locale),WALLET_NOT_VERIFIED,locale);
  }
  assert.equal(i18n(WALLET_NOT_VERIFIED,'fr'),'Vérifiez la propriété de votre portefeuille avant de créer la carte.');
});
