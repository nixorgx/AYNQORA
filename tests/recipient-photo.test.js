import test from 'node:test';
import assert from 'node:assert/strict';
import {createRecipientPhotoHandler} from '../supabase/functions/recipient-photo/handler.js';
import {createAvatarService,recipientPhotoDataUrl,AVATAR_LIMIT,normalizePublicName} from '../src/avatar.js';
const ID='AYN-A1B2C3D4E5F60718293A', ADDRESS='G'+'A'.repeat(55), OTHER='G'+'B'.repeat(55);
const PAYER='11111111-1111-4111-8111-111111111111', OWNER='22222222-2222-4222-8222-222222222222';
// Synthetic WebP container header used to exercise byte validation, not a real user's photo.
const bytes=Buffer.from('RIFF0000WEBPVP8 ','ascii'), encoded=bytes.toString('base64');
function fixture({share=false,name='',allowed=true,card=true,photo=new Blob([bytes],{type:'image/webp'})}={}){
  const calls={auth:0,rate:0,card:0,preferences:0,downloads:0};
  const auth={auth:{async getUser(token){calls.auth++;return token==='valid-user'?{data:{user:{id:PAYER}},error:null}:{data:null,error:true};}}};
  const admin={
    async rpc(name,args){calls.rate++;assert.equal(name,'ayn_consume_recipient_photo_lookup');assert.equal(args.p_user_id,PAYER);return {data:allowed,error:null};},
    from(table){const filters={};return {select(){return this;},eq(k,v){filters[k]=v;return this;},async maybeSingle(){
      if(table==='ayn_virtual_cards'){calls.card++;return {data:card&&filters.public_id===ID&&filters.wallet_address===ADDRESS&&filters.network==='testnet'?{public_id:ID,wallet_address:ADDRESS,network:'testnet',user_id:OWNER}:null,error:null};}
      assert.equal(table,'ayn_recipient_photo_preferences');calls.preferences++;assert.equal(filters.user_id,OWNER);return {data:{share_with_payers:share,public_name:name},error:null};
    }};},
    storage:{from(bucket){assert.equal(bucket,'ayn-profile-photos');return {async download(path){calls.downloads++;assert.equal(path,OWNER+'/avatar.webp');return {data:photo,error:null};}};}}
  };
  const handler=createRecipientPhotoHandler({auth,admin});
  const send=async(body={card_id:ID,wallet_address:ADDRESS},token='valid-user')=>handler(new Request('https://example.invalid/recipient-photo',{method:'POST',headers:{...(token?{authorization:'Bearer '+token}:{}),'content-type':'application/json'},body:JSON.stringify(body)}));
  return {calls,send};
}
test('recipient photo rejects unauthenticated and invalid callers without touching the private bucket',async()=>{
 const f=fixture({share:true});
 assert.equal((await f.send(undefined,'')).status,401);
 assert.equal((await f.send(undefined,'invalid')).status,401);
 assert.equal((await f.send({card_id:ID,wallet_address:'invalid'})).status,400);
 assert.equal(f.calls.rate,0);assert.equal(f.calls.downloads,0);
});
test('recipient photo requires consent and an exact card/address match',async()=>{
 const privateOwner=fixture();
 assert.deepEqual(await (await privateOwner.send()).json(),{photo:null});
 assert.equal(privateOwner.calls.downloads,0);
 const wrong=fixture({share:true});
 assert.deepEqual(await (await wrong.send({card_id:ID,wallet_address:OTHER})).json(),{photo:null});
 assert.equal(wrong.calls.preferences,0);assert.equal(wrong.calls.downloads,0);
});
test('recipient photo returns only the current image and public identifiers without caching',async()=>{
 const f=fixture({share:true});
 const response=await f.send();
 assert.equal(response.status,200);assert.equal(response.headers.get('cache-control'),'no-store');
 const data=await response.json();
 assert.deepEqual(data,{card_id:ID,wallet_address:ADDRESS,photo:encoded});
 assert.equal(f.calls.downloads,1);
 assert.equal(recipientPhotoDataUrl(data.photo),'data:image/webp;base64,'+encoded);
});
test('recipient photo honors the rate limit and treats missing or invalid images as optional',async()=>{
 const limited=fixture({share:true,allowed:false});
 assert.equal((await limited.send()).status,429);assert.equal(limited.calls.card,0);
 for(const photo of [null,new Blob(['not an image'],{type:'image/webp'}),new Blob([bytes],{type:'image/png'}),new Blob([new Uint8Array(AVATAR_LIMIT+1)],{type:'image/webp'})]){
   const f=fixture({share:true,photo});
   assert.deepEqual(await (await f.send()).json(),{photo:null});
 }
});
test('browser photo service rejects mismatched identities, unsupported bytes and failed requests',async()=>{
 let response={data:{card_id:ID,wallet_address:ADDRESS,photo:encoded},error:null};
 const service=createAvatarService({client:{functions:{async invoke(name,args){assert.equal(name,'recipient-photo');assert.deepEqual(args.body,{card_id:ID,wallet_address:ADDRESS});return response;}}}});
 const card={public_id:ID,wallet_address:ADDRESS};
 assert.equal(await service.readRecipient(card),'data:image/webp;base64,'+encoded);
 response.data.wallet_address=OTHER;assert.equal(await service.readRecipient(card),'');
 response={data:null,error:true};assert.equal(await service.readRecipient(card),'');
 assert.equal(recipientPhotoDataUrl('data:image/svg+xml,<svg/>'),'');
 assert.equal(recipientPhotoDataUrl(Buffer.from('fake image').toString('base64')),'');
 const max=Buffer.alloc(AVATAR_LIMIT);bytes.copy(max);
 assert.ok(recipientPhotoDataUrl(max.toString('base64')).startsWith('data:image/webp;base64,'));
});

test('explicit public name is visible for a matched card even with photo sharing off',async()=>{
 const f=fixture({name:'Nico',share:false});
 assert.deepEqual(await (await f.send()).json(),{card_id:ID,wallet_address:ADDRESS,photo:null,public_name:'Nico'});
 assert.equal(f.calls.downloads,0);
 assert.deepEqual(await (await f.send({card_id:ID,wallet_address:OTHER})).json(),{photo:null});
});
test('public name save updates only the caller profile name and permits clearing it',async()=>{
 const writes=[];
 const service=createAvatarService({client:{from(table){assert.equal(table,'ayn_recipient_photo_preferences');return {async upsert(row){writes.push(row);return {error:null};}};}}});
 assert.equal(await service.setPublicName(OWNER,'  Nico  '),'Nico');
 await service.setPublicName(OWNER,'');
 assert.deepEqual(writes,[{user_id:OWNER,public_name:'Nico'},{user_id:OWNER,public_name:''}]);
 assert.throws(()=>normalizePublicName('a'.repeat(61)),/60/);
 assert.throws(()=>normalizePublicName('a\u202eb'),/60/);
});
