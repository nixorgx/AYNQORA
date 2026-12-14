import test from 'node:test';
import assert from 'node:assert/strict';

const CARD_ID='AYN-'+'A1B2C3D4E5F60718293A';
const ADDRESS='G'+'A'.repeat(55);
const ROW={public_id:CARD_ID,wallet_address:ADDRESS,network:'testnet',issued_at:'2026-12-10T18:00:00Z',theme:'original'};

function fixture() {
  let issued=null;
  let issueCount=0;
  const listeners={};
  const app={innerHTML:''};
  const toast={textContent:'',classList:{add(){},remove(){}}};
  const chain=()=>({
    eq(){return this;},order(){return this;},
    limit:async()=>({data:[],error:null})
  });
  const client={
    auth:{
      async getUser(){return {data:{user:{id:'account-virtual-card',email:'client@example.com'}},error:null};},
      onAuthStateChange(){return {data:{subscription:{unsubscribe(){}}}};}
    },
    from(table){
      if(table==='ayn_virtual_cards')return {
        select(){return {eq(){return {maybeSingle:async()=>({data:issued,error:null})};}};},
        insert(values){
          issueCount++;
          assert.deepEqual(values,{user_id:'account-virtual-card',wallet_address:ADDRESS,theme:'original'});
          issued=ROW;
          return {select(){return {single:async()=>({data:ROW,error:null})};}};
        }
      };
      if(table==='ayn_wallets')return {select(){return {eq(){return {order(){return {limit:async()=>({data:[{public_key:ADDRESS,verified_at:'2026-12-10T17:00:00Z'}],error:null})};}};}};}};
      return {select:()=>chain()};
    },
    rpc:async(_name,params)=>({data:params?.p_public_id===CARD_ID?[ROW]:[],error:null})
  };
  globalThis.document={
    activeElement:{isConnected:false},
    body:{classList:{toggle(){}}},
    querySelector(selector){return selector==='#app'?app:selector==='#toast'?toast:null;},
    addEventListener(type,handler){listeners[type]=handler;}
  };
  globalThis.location={hash:'#/app/card',origin:'https://aynqora.vercel.app',pathname:'/'};
  globalThis.window={
    AYNQORA_CONFIG:{supabaseUrl:'https://valid-project.supabase.co',supabasePublishableKey:'sb_publishable_abcdefghijklmnopqrstuvwxyz'},
    supabase:{createClient(){return client;}},
    location:globalThis.location,scrollTo(){},addEventListener(type,fn){listeners[type]=fn;}
  };
  globalThis.localStorage={getItem(){return null;},setItem(){},removeItem(){}};
  globalThis.fetch=async url=>({status:200,ok:true,json:async()=>url.includes('/payments')?{_embedded:{records:[]}}:{balances:[{asset_type:'native',balance:'25'}]}});
  globalThis.confirm=()=>true;
  return {listeners,app,getIssueCount:()=>issueCount};
}

test('account can issue a virtual card once and public pay page resolves its Testnet destination',async()=>{
  const {listeners,app,getIssueCount}=fixture();
  await import('../src/app.js?virtualCardTest='+Date.now());
  await new Promise(resolve=>setTimeout(resolve,50));
  assert.match(app.innerHTML,/data-action="issue-virtual-card"/);
  assert.match(app.innerHTML,/OBTENER TARJETA VIRTUAL/);
  const button={dataset:{action:'issue-virtual-card'}};
  const click={target:{closest(selector){return selector==='[data-action]'?button:null;}}};
  await listeners.click(click);
  assert.equal(getIssueCount(),1);
  assert.match(app.innerHTML,/AYN A1B2/);
  assert.doesNotMatch(app.innerHTML,/data-action="issue-virtual-card"/);
  await listeners.click(click);
  assert.equal(getIssueCount(),1);
  globalThis.location.hash='#/pay/'+CARD_ID;
  listeners.hashchange();
  await new Promise(resolve=>setTimeout(resolve,15));
  assert.match(app.innerHTML,/card-payment-form/);
  assert.match(app.innerHTML,new RegExp(ADDRESS));
});

test('guest virtual card section has no issuance button and asks for login',async()=>{
  const {listeners,app}=fixture();
  globalThis.location.hash='#/explore/card';
  await import('../src/app.js?guestCardTest='+Date.now());
  await new Promise(resolve=>setTimeout(resolve,30));
  assert.match(app.innerHTML,/Inicia sesión para obtener una tarjeta virtual permanente/);
  assert.doesNotMatch(app.innerHTML,/data-action="issue-virtual-card"/);
  assert.equal(typeof listeners.click,'function');
});
