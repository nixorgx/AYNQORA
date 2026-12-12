import test from 'node:test';
import assert from 'node:assert/strict';

const CARD_ID='AYN-'+'A1B2C3D4E5F60718293A';
const ADDRESS='G'+'A'.repeat(55);

function setup({alreadyIssued=true,theme='pearl'}={}) {
  const logs={inserts:[],updates:[],requestQueries:[]}, listeners={},app={innerHTML:''};
  const toast={textContent:'',classList:{add(){},remove(){}}};
  let stored=alreadyIssued?{public_id:CARD_ID,wallet_address:ADDRESS,network:'testnet',issued_at:'2026-12-10T18:00:00Z',theme}:null;
  const rows=()=>({data:[],error:null});
  const client={
    auth:{
      async getUser(){return {data:{user:{id:'theme-owner',email:'theme-user@example.com'}},error:null};},
      onAuthStateChange(){return {data:{subscription:{unsubscribe(){}}}};}
    },
    from(table){
      if(table==='ayn_virtual_cards')return {
        select(){return {eq(){return {maybeSingle:async()=>({data:stored,error:null})};}};},
        insert(payload){
          logs.inserts.push(payload);
          stored={public_id:CARD_ID,wallet_address:ADDRESS,network:'testnet',issued_at:'2026-12-10T18:00:00Z',theme:payload.theme};
          return {select(){return {single:async()=>({data:stored,error:null})};}};
        },
        update(payload){
          logs.updates.push(payload);
          return {eq(name,user){
            assert.equal(name,'user_id');assert.equal(user,'theme-owner');
            return {select(){return {single:async()=>{stored={...stored,...payload};return {data:stored,error:null};}};}};
          }};
        }
      };
      if(table==='ayn_wallets')return {select(){return {eq(){return {order(){return {limit:async()=>({data:[{public_key:ADDRESS,verified_at:'2026-12-10T17:00:00Z'}],error:null})};}};}};}};
      if(table==='ayn_payment_requests'){
        const filters={};
        const query={
          select(){return this;},
          eq(column,value){filters[column]=value;return this;},
          order(){return this;},
          async limit(){assert.equal(filters.user_id,'theme-owner');assert.ok(['personal','business'].includes(filters.workspace));logs.requestQueries.push({...filters});return rows();}
        };
        return query;
      }
      return {select(){return {eq(){return {order(){return {limit:async()=>rows()};},limit:async()=>rows()};}};}};
    }
  };
  globalThis.document={
    activeElement:{isConnected:false},body:{classList:{toggle(){}}},
    querySelector(query){return query==='#app'?app:query==='#toast'?toast:null;},
    addEventListener(name,handler){listeners[name]=handler;}
  };
  globalThis.location={hash:'#/app/card',origin:'https://aynqora.vercel.app',pathname:'/'};
  globalThis.window={
    AYNQORA_CONFIG:{supabaseUrl:'https://project.supabase.co',supabasePublishableKey:'sb_publishable_abcdefghijklmnopqrstuvwxyz'},
    supabase:{createClient(){return client;}},
    location:globalThis.location,scrollTo(){},addEventListener(name,cb){listeners[name]=cb;}
  };
  globalThis.localStorage={getItem(){return null;},setItem(){},removeItem(){}};
  globalThis.confirm=()=>true;
  globalThis.fetch=async()=>({status:200,ok:true,json:async()=>({balances:[{asset_type:'native',balance:'25'}]})});
  function toggleThemes() {
    const node={dataset:{action:'toggle-card-themes'}};
    return listeners.click({target:{closest(selector){return selector==='[data-action]'?node:null;}}});
  }
  function clickTheme(id) {
    const node={dataset:{action:'choose-card-theme',theme:id}};
    return listeners.click({target:{closest(selector){return selector==='[data-action]'?node:null;}}});
  }
  async function clickIssue(){
    const node={dataset:{action:'issue-virtual-card'}};
    return listeners.click({target:{closest(selector){return selector==='[data-action]'?node:null;}}});
  }
  return {logs,app,listeners,toggleThemes,clickTheme,clickIssue,getCard:()=>stored};
}

test('existing card loads a saved style and swaps designs without creating another card',async()=>{
  const f=setup({alreadyIssued:true,theme:'pearl'});
  await import('../src/app.js?selectSavedTheme='+Date.now());
  await new Promise(resolve=>setTimeout(resolve,45));
  assert.match(f.app.innerHTML,/ayn-card-visual theme-pearl issued/);
  assert.match(f.app.innerHTML,/class="ayn-card-brand-mark" src="\.\/assets\/aynqora-original-mark\.png"/);
  assert.match(f.app.innerHTML,/DECIDE TU DISEÑO/);
  assert.match(f.app.innerHTML,/data-action="toggle-card-themes" aria-expanded="false"/);
  assert.doesNotMatch(f.app.innerHTML,/data-action="choose-card-theme"/);
  await f.toggleThemes();
  assert.match(f.app.innerHTML,/data-action="toggle-card-themes" aria-expanded="true"/);
  assert.equal((f.app.innerHTML.match(/data-action="choose-card-theme"/g)||[]).length,6);
  await f.toggleThemes();
  assert.doesNotMatch(f.app.innerHTML,/data-action="choose-card-theme"/);
  assert.match(f.app.innerHTML,/data-action="toggle-card-themes" aria-expanded="false"/);
  await f.toggleThemes();
  assert.match(f.app.innerHTML,/data-theme="pearl" aria-pressed="true"/);
  assert.doesNotMatch(f.app.innerHTML,/\bCVV\b|chip de tarjeta|VENCE \d/);
  await f.clickTheme('aurora');
  assert.match(f.app.innerHTML,/ayn-card-visual theme-aurora issued/);
  assert.deepEqual(f.logs.updates,[{theme:'aurora'}]);
  assert.equal(f.getCard().public_id,CARD_ID);
  assert.equal(f.getCard().wallet_address,ADDRESS);
  assert.equal(f.logs.inserts.length,0);
});

test('new card can be issued once with a theme selected before issuance',async()=>{
  const f=setup({alreadyIssued:false});
  await import('../src/app.js?selectBeforeIssuance='+Date.now());
  await new Promise(resolve=>setTimeout(resolve,40));
  assert.deepEqual(f.logs.requestQueries.map(q=>q.workspace).sort(),['business','personal']);
  assert.match(f.app.innerHTML,/OBTENER TARJETA VIRTUAL/);
  assert.doesNotMatch(f.app.innerHTML,/data-action="choose-card-theme"/);
  await f.toggleThemes();
  await f.clickTheme('ocean');
  assert.match(f.app.innerHTML,/ayn-card-visual theme-ocean not-issued/);
  await f.clickIssue();
  assert.deepEqual(f.logs.inserts,[{user_id:'theme-owner',wallet_address:ADDRESS,theme:'ocean'}]);
  assert.doesNotMatch(f.app.innerHTML,/data-action="issue-virtual-card"/);
  assert.match(f.app.innerHTML,/ayn-card-visual theme-ocean issued/);
  assert.equal(f.getCard().public_id,CARD_ID);
});
