import test from 'node:test';
import assert from 'node:assert/strict';
import {createAvatarService,avatarPath,AVATAR_BUCKET,AVATAR_LIMIT} from '../src/avatar.js';
const id='12345678-1234-1234-1234-123456789abc';
test('avatar replacement uses the same object key and upsert without accumulating files',async()=>{
 const objects=new Map(),writes=[];
 const b={async upload(key,blob,opts){writes.push({key,opts});objects.set(key,blob);return {error:null};},async download(key){return {data:objects.get(key),error:null};},async remove(keys){keys.forEach(k=>objects.delete(k));return {error:null};}};
 const service=createAvatarService({client:{storage:{from(name){assert.equal(name,AVATAR_BUCKET);return b;}}}});
 const first=new Blob(['first'],{type:'image/webp'}),second=new Blob(['second'],{type:'image/webp'});
 await service.save(id,first);await service.save(id,second);
 assert.equal(objects.size,1);assert.equal(await service.read(id),second);
 assert.equal(writes[0].key,writes[1].key);assert.equal(writes[1].opts.upsert,true);
 await service.remove(id);assert.equal(objects.size,0);
 await assert.rejects(service.save(id,new Blob(['bad'],{type:'image/png'})));
 await assert.rejects(service.save(id,new Blob([new Uint8Array(AVATAR_LIMIT+1)],{type:'image/webp'})));
 assert.throws(()=>avatarPath('../another-user'));
});
