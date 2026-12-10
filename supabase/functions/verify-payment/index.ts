// AYNQORA / Supabase Edge Function. Testnet only, no custody.
// Secrets SUPABASE_SERVICE_ROLE_KEY and SUPABASE_URL stay server-side.
import { createClient } from 'npm:@supabase/supabase-js@2.57.0';

const url = Deno.env.get('SUPABASE_URL') || '';
const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';
const publishableKey = Deno.env.get('SUPABASE_ANON_KEY') || '';
const horizon = 'https://horizon-testnet.stellar.org';
const admin = createClient(url, serviceKey, { auth:{ persistSession:false, autoRefreshToken:false } });
const publicClient = createClient(url, publishableKey, { auth:{ persistSession:false, autoRefreshToken:false } });
const uuidPattern=/^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
const hashPattern=/^[a-f0-9]{64}$/i;
function respond(status:number, message:string, details:Record<string,unknown>={}) {
  return new Response(JSON.stringify({message,...details}), {status,headers:{'content-type':'application/json','cache-control':'no-store','Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'authorization, x-client-info, apikey, content-type, x-supabase-api-version','Access-Control-Allow-Methods':'POST, OPTIONS'}});
}
function units(value:unknown):bigint|null {
  const str=String(value ?? '').trim();
  if(!/^(0|[1-9]\d{0,9})(\.\d{1,7})?$/.test(str)) return null;
  const [a,b='']=str.split('.');return BigInt(a)*10000000n+BigInt(b.padEnd(7,'0'));
}
async function horizonJson(path:string) {
  const ctrl=new AbortController();const timeout=setTimeout(()=>ctrl.abort(),6500);
  try { const res=await fetch(`${horizon}${path}`,{headers:{accept:'application/json'},signal:ctrl.signal});
    if(!res.ok) throw new Error(`Horizon respondió ${res.status}`);
    return await res.json();
  } finally {clearTimeout(timeout);}
}
Deno.serve(async request=>{
  if (request.method === 'OPTIONS') return new Response('ok', { headers: { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-supabase-api-version', 'Access-Control-Allow-Methods': 'POST, OPTIONS' } });
  if(request.method!=='POST') return respond(405,'Solo POST');
  if(!url || !serviceKey || !publishableKey) return respond(503,'Verificación no configurada');
  const bearer=request.headers.get('authorization')||'';
  if(!bearer.startsWith('Bearer ')) return respond(401,'Sesión requerida');
  const jwt=bearer.slice(7);
  const {data:identity,error:authError}=await publicClient.auth.getUser(jwt);
  if(authError || !identity?.user) return respond(401,'Sesión inválida');
  const userId=identity.user.id;
  let body:{request_id?:string;transaction_hash?:string};
  try {body=await request.json();}catch{return respond(400,'JSON inválido');}
  const id=String(body.request_id||'');const hash=String(body.transaction_hash||'').toLowerCase();
  if(!uuidPattern.test(id)||!hashPattern.test(hash)) return respond(400,'Identificador o hash inválido');
  const {count,error:auditError}=await admin.from('ayn_audit_events').select('id',{count:'exact',head:true})
     .eq('user_id',userId).eq('kind','verify_request').gte('created_at',new Date(Date.now()-60000).toISOString());
  if(auditError) return respond(503,'No se pudo comprobar el límite de verificación');
  // The count query is scoped to this user; never trust a client-provided owner.
  if((count||0)>=8) return respond(429,'Demasiadas verificaciones. Intenta en un minuto.');
  await admin.from('ayn_audit_events').insert({user_id:userId,kind:'verify_request',request_id:id});
  const {data:invoice,error:dbError}=await admin.from('ayn_payment_requests').select('*').eq('id',id).eq('user_id',userId).single();
  if(dbError||!invoice) return respond(404,'Solicitud inexistente o no autorizada');
  if(invoice.status==='paid' && invoice.transaction_hash===hash) return respond(200,'Pago ya confirmado',{confirmed:true,hash});
  if(invoice.status!=='pending') return respond(409,'La solicitud no está pendiente');
  if(invoice.network!=='testnet') return respond(409,'La red no coincide');
  try {
    const tx=await horizonJson(`/transactions/${encodeURIComponent(hash)}`);
    if(tx.successful!==true || tx.hash?.toLowerCase()!==hash) return respond(422,'La transacción no está confirmada');
    if(tx.memo_type!=='text'||tx.memo!==invoice.memo) return respond(422,'El memo no coincide');
    const time=Date.parse(tx.created_at);const created=Date.parse(invoice.created_at);
    if(!Number.isFinite(time)|| time < created-120000 || time>Date.parse(invoice.expires_at)) return respond(422,'Pago fuera del periodo de validez');
    const page=await horizonJson(`/transactions/${encodeURIComponent(hash)}/operations?limit=200`);
    const matches=(page._embedded?.records||[]).some((op:Record<string,unknown>)=>
      op.type==='payment' && op.to===invoice.wallet_address && units(op.amount)===units(invoice.amount) &&
      ((invoice.asset_code==='XLM'&&op.asset_type==='native') ||
       (invoice.asset_code!=='XLM' && op.asset_code===invoice.asset_code && op.asset_issuer===invoice.asset_issuer)));
    if(!matches) return respond(422,'El activo, monto o destinatario no coincide');
    const {data:confirmed,error:confirmError}=await admin.rpc('ayn_confirm_payment',{
      p_request_id:id,p_transaction_hash:hash,p_confirmed_at:tx.created_at,
    });
    if(confirmError) return respond(409,'La transacción ya se utilizó o no se pudo registrar');
    if(!confirmed) return respond(409,'Esta solicitud ya fue procesada');
    return respond(200,'Pago confirmado en la red Stellar Testnet',{confirmed:true,hash,confirmed_at:tx.created_at});
  } catch(_error) {return respond(503,'No se pudo verificar la red Stellar en este momento');}
});
