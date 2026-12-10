import test from 'node:test';
import assert from 'node:assert/strict';
import { createVirtualCardService, isVirtualCardId, formatVirtualCardId, virtualCardPayUrl, parseVirtualCardQr } from '../src/virtual-card.js';
import { resolvePage } from '../src/routes.js';

const ADDRESS='G'+'A'.repeat(55);
const CARD_ID='AYN-'+'A1B2C3D4E5F60718293A';
const ROW={public_id:CARD_ID,wallet_address:ADDRESS,network:'testnet',issued_at:'2026-12-10T18:00:00Z',theme:'original'};

test('public card identifier is non-bank format and payment link contains no wallet key or secret',()=>{
  assert.equal(isVirtualCardId(CARD_ID),true);
  assert.equal(isVirtualCardId('AYN-12345678'),false);
  assert.equal(isVirtualCardId('4111111111111111'),false);
  assert.equal(formatVirtualCardId(CARD_ID),'AYN A1B2  C3D4  E5F6  0718  293A');
  assert.equal(virtualCardPayUrl(CARD_ID,'https://aynqora.vercel.app'),'https://aynqora.vercel.app/#/pay/'+CARD_ID);
  assert.doesNotMatch(virtualCardPayUrl(CARD_ID),/G[A-Z2-7]{55}|secret|pin/i);
  assert.throws(()=>virtualCardPayUrl('AYN-bad'),/identificador/);
});

test('virtual card issuance submits only owner ID and linked Stellar address and uses server-issued identifier',async()=>{
  let payload;
  const client={from(table){
    assert.equal(table,'ayn_virtual_cards');
    return {insert(value){
      payload=value;
      return {select(fields){
        assert.match(fields,/public_id/);
        return {single:async()=>({data:ROW,error:null})};
      }};
    }};
  }};
  const card=await createVirtualCardService({client}).issueCard('user-one',ADDRESS);
  assert.deepEqual(payload,{user_id:'user-one',wallet_address:ADDRESS,theme:'original'});
  assert.deepEqual(card,ROW);
  assert.equal(Object.hasOwn(payload,'public_id'),false);
});

test('duplicate issuance returns the previously issued card instead of generating a new one',async()=>{
  const calls=[];
  const client={from(table){
    calls.push(table);
    return {
      insert(){return {select(){return {single:async()=>({data:null,error:{code:'23505',message:'duplicate key'}})};}};},
      select(){return {eq(){return {maybeSingle:async()=>({data:ROW,error:null})};}};}
    };
  }};
  const original=await createVirtualCardService({client}).issueCard('user-one',ADDRESS);
  assert.deepEqual(original,ROW);
  assert.deepEqual(calls,['ayn_virtual_cards','ayn_virtual_cards']);
});

test('card lookup uses an owner-filtered select and can return a missing card',async()=>{
  const keys=[];
  const client={from(table){assert.equal(table,'ayn_virtual_cards');return {select(fields){
    assert.equal(fields,'public_id,wallet_address,network,issued_at,theme');
    return {eq(k,v){keys.push([k,v]);return {maybeSingle:async()=>({data:null,error:null})};}};
  }};}};
  const result=await createVirtualCardService({client}).getCard('owner-1');
  assert.equal(result,null);
  assert.deepEqual(keys,[['user_id','owner-1']]);
});

test('public lookup returns only the addressed valid Testnet destination',async()=>{
  const calls=[];
  const client={rpc:async(method,arg)=>{calls.push([method,arg]);return {data:[{public_id:CARD_ID,wallet_address:ADDRESS,network:'testnet'}],error:null};}};
  const card=await createVirtualCardService({client}).resolveCard(CARD_ID);
  assert.equal(card.wallet_address,ADDRESS);
  assert.deepEqual(calls,[['resolve_ayn_virtual_card',{p_public_id:CARD_ID}]]);
  await assert.rejects(createVirtualCardService({client}).resolveCard('invalid'),/identificador/);
  assert.equal(calls.length,1);
});

test('public lookup rejects invalid wallet addresses or wrong networks',async()=>{
  const result=async row=>createVirtualCardService({client:{rpc:async()=>({data:[row],error:null})}}).resolveCard(CARD_ID);
  await assert.rejects(result({public_id:CARD_ID,wallet_address:'invalid',network:'testnet'}),/datos/);
  await assert.rejects(result({public_id:CARD_ID,wallet_address:ADDRESS,network:'public'}),/datos/);
});

test('card page is private but a payment link is publicly readable',()=>{
  assert.equal(resolvePage('#/app/card',false,'anonymous').page,'login');
  assert.equal(resolvePage('#/app/card',true,'authenticated').page,'card');
  assert.equal(resolvePage('#/explore/card',false,'anonymous').page,'card');
  assert.equal(resolvePage('#/pay/'+CARD_ID,false,'anonymous').page,'pay-card');
});

test('scanner recognizes AYNQORA card URLs and IDs alongside SEP-7',()=>{
  assert.equal(parseVirtualCardQr('https://aynqora.vercel.app/#/pay/'+CARD_ID),CARD_ID);
  assert.equal(parseVirtualCardQr(CARD_ID),CARD_ID);
  assert.equal(parseVirtualCardQr('https://aynqora.vercel.app/#/pay/'+CARD_ID.toLowerCase()),CARD_ID);
  assert.equal(parseVirtualCardQr('web+stellar:pay?destination='+ADDRESS),null);
});

test('scanner rejects payment-card links from untrusted websites or malformed identifiers',()=>{
  assert.equal(parseVirtualCardQr('https://aynqora.vercel.app.attacker.invalid/#/pay/'+CARD_ID),null);
  assert.equal(parseVirtualCardQr('https://attacker.invalid/#/pay/'+CARD_ID),null);
  assert.equal(parseVirtualCardQr('https://aynqora.vercel.app/#/pay/AYN-1234'),null);
  assert.equal(parseVirtualCardQr('javascript:alert(1)'),null);
});
