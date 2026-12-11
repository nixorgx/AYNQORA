import test from 'node:test';
import assert from 'node:assert/strict';
import { CARD_THEMES, isCardTheme, normalizeCardTheme, cardThemeInfo } from '../src/card-themes.js';
import { createVirtualCardService } from '../src/virtual-card.js';

const ADDRESS='G'+'A'.repeat(55);
const CARD_ID='AYN-'+'A1B2C3D4E5F60718293A';
const base={public_id:CARD_ID,wallet_address:ADDRESS,network:'testnet',issued_at:'2026-12-10T18:00:00Z'};

test('card gallery contains the original plus exactly five distinct styles',()=>{
  assert.equal(CARD_THEMES.length,6);
  assert.deepEqual(CARD_THEMES.map(x=>x.id),['original','ocean','pearl','aurora','onyx','emerald']);
  assert.equal(new Set(CARD_THEMES.map(x=>x.id)).size,6);
  assert.ok(CARD_THEMES.every(x=>x.name&&x.description));
  assert.ok(CARD_THEMES.every(x=>isCardTheme(x.id)));
  assert.equal(normalizeCardTheme('fake'),'original');
  assert.equal(cardThemeInfo('aurora').name,'Aurora');
});

test('issuance atomically assigns chosen style without changing the virtual payment ID',async()=>{
  const payloads=[];
  const client={from(table){
    assert.equal(table,'ayn_virtual_cards');
    return {insert(payload){
      payloads.push(payload);
      return {select(fields){
        assert.match(fields,/theme/);
        return {single:async()=>({data:{...base,theme:payload.theme},error:null})};
      }};
    }};
  }};
  const card=await createVirtualCardService({client}).issueCard('owner-a',ADDRESS,'aurora');
  assert.deepEqual(payloads,[{user_id:'owner-a',wallet_address:ADDRESS,theme:'aurora'}]);
  assert.deepEqual(card,{...base,theme:'aurora'});
});

test('style update edits only the allowed theme column and filters by signed-in owner',async()=>{
  const updates=[];
  const client={from(table){
    assert.equal(table,'ayn_virtual_cards');
    return {update(payload){
      updates.push(payload);
      return {eq(column,value){
        assert.equal(column,'user_id');assert.equal(value,'owner-a');
        return {select(fields){
          assert.match(fields,/theme/);
          return {single:async()=>({data:{...base,theme:payload.theme},error:null})};
        }};
      }};
    }};
  }};
  const updated=await createVirtualCardService({client}).updateCardTheme('owner-a','emerald');
  assert.deepEqual(updates,[{theme:'emerald'}]);
  assert.equal(updated.public_id,CARD_ID);
  assert.equal(updated.wallet_address,ADDRESS);
});

test('malicious styles cannot be submitted or saved',async()=>{
  let touches=0;
  const card=createVirtualCardService({client:{from(){touches++;throw Error('Unexpected database call');}}});
  await assert.rejects(card.issueCard('owner-a',ADDRESS,'../../hack'),/diseño/);
  await assert.rejects(card.updateCardTheme('owner-a','admin'),/diseño/);
  assert.equal(touches,0);
});

test('service returns a clear failure when theme storage rejects the change',async()=>{
  const client={from(){return {update(){return {eq(){return {select(){return {single:async()=>({data:null,error:{message:'Not allowed'}})};}};}};}};}};
  await assert.rejects(createVirtualCardService({client}).updateCardTheme('owner-a','pearl'),/Not allowed/);
});
