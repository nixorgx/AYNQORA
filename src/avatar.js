export const AVATAR_BUCKET='ayn-profile-photos';
export const AVATAR_LIMIT=262144;
export function avatarPath(userId){
  if(typeof userId!=='string'||!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(userId))throw new Error('No se pudo verificar el usuario.');
  return userId.toLowerCase()+'/avatar.webp';
}
export async function prepareAvatar(file){
  if(!file||!['image/jpeg','image/png','image/webp'].includes(file.type)||file.size>10*1024*1024)throw new Error('Selecciona una imagen JPG, PNG o WebP de hasta 10 MB.');
  let bitmap;
  try{
    bitmap=await createImageBitmap(file);
    const side=Math.min(bitmap.width,bitmap.height);
    if(!side)throw Error();
    const canvas=document.createElement('canvas');canvas.width=canvas.height=Math.min(side,384);
    const context=canvas.getContext('2d');if(!context)throw Error();
    context.drawImage(bitmap,(bitmap.width-side)/2,(bitmap.height-side)/2,side,side,0,0,canvas.width,canvas.height);
    for(const quality of [.85,.7,.5,.3]){
      const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/webp',quality));
      if(blob?.type==='image/webp'&&blob.size<=AVATAR_LIMIT)return blob;
    }
    throw Error();
  }catch{throw new Error('No se pudo procesar la imagen.');}finally{bitmap?.close();}
}
export function createAvatarService(auth){
  const bucket=()=>auth.client?.storage?.from(AVATAR_BUCKET);
  function requireBucket(){const b=bucket();if(!b)throw new Error('No se pudo acceder a las fotos de perfil.');return b;}
  return {
    async getSharing(id){const client=auth.client;if(!client)return false;const {data,error}=await client.from('ayn_recipient_photo_preferences').select('share_with_payers').eq('user_id',id).maybeSingle();if(error)throw error;return data?.share_with_payers===true;},
    async setSharing(id,enabled){const client=auth.client;if(!client)throw new Error('No se pudo acceder a las fotos de perfil.');const {error}=await client.from('ayn_recipient_photo_preferences').upsert({user_id:id,share_with_payers:enabled===true},{onConflict:'user_id'});if(error)throw error;},
    async readRecipient(card){
      if(!/^AYN-[0-9A-F]{20}$/.test(card?.public_id||'')||!/^G[A-Z2-7]{55}$/.test(card?.wallet_address||''))return '';
      const fn=auth.client?.functions;if(!fn)return '';
      try{const {data,error}=await fn.invoke('recipient-photo',{body:{card_id:card.public_id,wallet_address:card.wallet_address}});if(error||data?.card_id!==card.public_id||data?.wallet_address!==card.wallet_address)return '';return recipientPhotoDataUrl(data.photo);}catch{return '';}
    },
    async read(id){const b=bucket();if(!b)return null;const {data,error}=await b.download(avatarPath(id));if(error){if(['404','not_found','NoSuchKey'].includes(String(error.statusCode||error.code)))return null;throw error;}return data?.type==='image/webp'&&data.size<=AVATAR_LIMIT?data:null;},
    async save(id,photo){if(photo?.type!=='image/webp'||!photo.size||photo.size>AVATAR_LIMIT)throw new Error('No se pudo procesar la imagen.');const {error}=await requireBucket().upload(avatarPath(id),photo,{upsert:true,contentType:'image/webp',cacheControl:'0'});if(error)throw error;},
    async remove(id){const {error}=await requireBucket().remove([avatarPath(id)]);if(error)throw error;}
  };
}

export function recipientPhotoDataUrl(photo){
  if(typeof photo!=='string'||photo.length>Math.ceil(AVATAR_LIMIT/3)*4||!/^([A-Za-z0-9+/]{4})*([A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(photo))return '';
  try{const raw=atob(photo);if(raw.length<12||raw.length>AVATAR_LIMIT||raw.slice(0,4)!=='RIFF'||raw.slice(8,12)!=='WEBP')return '';return 'data:image/webp;base64,'+photo;}catch{return '';}
}
