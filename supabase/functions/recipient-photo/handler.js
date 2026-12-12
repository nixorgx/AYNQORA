const CARD=/^AYN-[0-9A-F]{20}$/;
const WALLET=/^G[A-Z2-7]{55}$/;
const OWNER=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const LIMIT=262144;
const headers={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'authorization, x-client-info, apikey, content-type, x-supabase-api-version','Access-Control-Allow-Methods':'POST, OPTIONS','Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Content-Type':'application/json'};
const json=(status,value)=>new Response(JSON.stringify(value),{status,headers});
const absent=()=>json(200,{photo:null});
export function createRecipientPhotoHandler({auth,admin}){
  return async request=>{
    if(request.method==='OPTIONS')return new Response(null,{status:204,headers});
    if(request.method!=='POST')return json(405,{photo:null});
    const token=/^Bearer ([^\s]+)$/i.exec(request.headers.get('authorization')||'')?.[1];
    if(!token)return json(401,{photo:null});
    try{
      const {data:identity,error:authError}=await auth.auth.getUser(token);
      if(authError||!identity?.user?.id||identity.user.is_anonymous===true)return json(401,{photo:null});
      if(Number(request.headers.get('content-length'))>512)return json(400,{photo:null});
      const raw=await request.text();if(raw.length>512)return json(400,{photo:null});
      let body;try{body=JSON.parse(raw)}catch{return json(400,{photo:null});}
      const id=body?.card_id,address=body?.wallet_address;
      if(typeof id!=='string'||typeof address!=='string'||!CARD.test(id)||!WALLET.test(address))return json(400,{photo:null});
      const {data:allowed,error:rateError}=await admin.rpc('ayn_consume_recipient_photo_lookup',{p_user_id:identity.user.id});
      if(rateError)return json(503,{photo:null});
      if(allowed!==true)return json(429,{photo:null});
      // An exact issued card must match the reviewed Testnet destination.
      const {data:card,error:cardError}=await admin.from('ayn_virtual_cards').select('user_id,public_id,wallet_address,network').eq('public_id',id).eq('wallet_address',address).eq('network','testnet').maybeSingle();
      if(cardError)return json(503,{photo:null});
      if(!card||card.public_id!==id||card.wallet_address!==address||card.network!=='testnet'||!OWNER.test(card.user_id))return absent();
      const {data:pref,error:prefError}=await admin.from('ayn_recipient_photo_preferences').select('share_with_payers,public_name').eq('user_id',card.user_id).maybeSingle();
      if(prefError)return json(503,{photo:null});
      const name=typeof pref?.public_name==='string'&&Array.from(pref.public_name).length<=60&&!/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/u.test(pref.public_name)?pref.public_name.trim():'';
      const profile=(photo)=>json(200,{card_id:id,wallet_address:address,photo,...(name?{public_name:name}:{})});
      const noPhoto=()=>name?profile(null):absent();
      if(pref?.share_with_payers!==true)return noPhoto();
      // Read the single current object. No public bucket, signed URL, owner ID or e-mail is returned.
      const {data:photo,error:photoError}=await admin.storage.from('ayn-profile-photos').download(card.user_id+'/avatar.webp');
      if(photoError||!photo||photo.size<12||photo.size>LIMIT||photo.type!=='image/webp')return noPhoto();
      const bytes=new Uint8Array(await photo.arrayBuffer());
      if(String.fromCharCode(...bytes.slice(0,4))!=='RIFF'||String.fromCharCode(...bytes.slice(8,12))!=='WEBP')return noPhoto();
      let binary='';for(let i=0;i<bytes.length;i+=8192)binary+=String.fromCharCode(...bytes.subarray(i,i+8192));
      return profile(btoa(binary));
    }catch{return json(503,{photo:null});}
  };
}
