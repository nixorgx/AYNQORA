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
    async read(id){const b=bucket();if(!b)return null;const {data,error}=await b.download(avatarPath(id));if(error){if(['404','not_found','NoSuchKey'].includes(String(error.statusCode||error.code)))return null;throw error;}return data?.type==='image/webp'&&data.size<=AVATAR_LIMIT?data:null;},
    async save(id,photo){if(photo?.type!=='image/webp'||!photo.size||photo.size>AVATAR_LIMIT)throw new Error('No se pudo procesar la imagen.');const {error}=await requireBucket().upload(avatarPath(id),photo,{upsert:true,contentType:'image/webp',cacheControl:'0'});if(error)throw error;},
    async remove(id){const {error}=await requireBucket().remove([avatarPath(id)]);if(error)throw error;}
  };
}
