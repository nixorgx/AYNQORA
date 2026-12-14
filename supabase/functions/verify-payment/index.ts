import { createClient } from 'npm:@supabase/supabase-js@2.57.0';
import {
  anyOperationMatches, corsHeaders, isAllowedOrigin, isRateLimited, isWellFormedInvoice,
  isWithinWindow, memoMatches, parseVerifyBody, RATE_LIMIT_WINDOW_MS, resolveProductionOrigin,
} from './logic.js';

const url = Deno.env.get('SUPABASE_URL') || '';
const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';
const publishableKey = Deno.env.get('SUPABASE_ANON_KEY') || '';
const horizon = 'https://horizon-testnet.stellar.org';
// Optional: custom production domain (bare https origin). Defaults to https://aynqora.vercel.app; Vercel previews stay allowed.
const productionOrigin = resolveProductionOrigin(Deno.env.get('AYNQORA_PRODUCTION_ORIGIN'));
const HORIZON_TIMEOUT_MS = 6500;
// amount is numeric(20,7); casting to text in PostgREST keeps every digit and
// never yields scientific notation, unlike the JSON number PostgREST returns.
const INVOICE_COLUMNS = 'id,user_id,wallet_address,amount_text:amount::text,asset_code,asset_issuer,memo,status,network,transaction_hash,created_at,expires_at';
const admin = createClient(url, serviceKey, { auth:{ persistSession:false, autoRefreshToken:false } });
const publicClient = createClient(url, publishableKey, { auth:{ persistSession:false, autoRefreshToken:false } });

function respond(origin:string|null, status:number, message:string, details:Record<string,unknown>={}) {
  return new Response(JSON.stringify({message,...details}), {status,headers:{
    ...corsHeaders(origin,productionOrigin),'content-type':'application/json','cache-control':'no-store',
  }});
}
async function audit(userId:string, kind:'verify_request'|'verify_failed', requestId:string|null) {
  return await admin.from('ayn_audit_events').insert({user_id:userId,kind,request_id:requestId});
}
async function horizonJson(path:string) {
  const ctrl=new AbortController();const timeout=setTimeout(()=>ctrl.abort(),HORIZON_TIMEOUT_MS);
  try { const res=await fetch(`${horizon}${path}`,{headers:{accept:'application/json'},signal:ctrl.signal});
    if(!res.ok) throw new Error(`Horizon respondió ${res.status}`);
    return await res.json();
  } finally {clearTimeout(timeout);}
}

Deno.serve(async request=>{
  const origin=request.headers.get('origin');
  if(origin!==null && !isAllowedOrigin(origin,productionOrigin)) return respond(null,403,'Origen no permitido');
  if (request.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders(origin,productionOrigin) });
  if(request.method!=='POST') return respond(origin,405,'Solo POST');
  if(!url || !serviceKey || !publishableKey) return respond(origin,503,'Verificación no configurada');
  const bearer=request.headers.get('authorization')||'';
  if(!bearer.startsWith('Bearer ')) return respond(origin,401,'Sesión requerida');
  const {data:identity,error:authError}=await publicClient.auth.getUser(bearer.slice(7));
  if(authError || !identity?.user) return respond(origin,401,'Sesión inválida');
  const userId=identity.user.id;

  let auditRequestId:string|null=null;
  const reject=async(status:number,message:string)=>{
    const {error}=await audit(userId,'verify_failed',auditRequestId);
    if(error) console.error('verify-payment: no se pudo registrar verify_failed',error.message);
    return respond(origin,status,message);
  };

  let body:unknown;
  try {body=await request.json();}catch{return await reject(400,'JSON inválido');}
  const parsed=parseVerifyBody(body);
  auditRequestId=parsed.id;
  if(!parsed.ok) return await reject(400,'Identificador o hash inválido');
  const {id,hash}=parsed;

  const {error:insertError}=await audit(userId,'verify_request',id);
  if(insertError) return await reject(503,'No se pudo comprobar el límite de verificación');
  const {count,error:countError}=await admin.from('ayn_audit_events').select('id',{count:'exact',head:true})
    .eq('user_id',userId).eq('kind','verify_request').gte('created_at',new Date(Date.now()-RATE_LIMIT_WINDOW_MS).toISOString());
  if(countError) return await reject(503,'No se pudo comprobar el límite de verificación');
  if(isRateLimited(count)) return await reject(429,'Demasiadas verificaciones. Intenta en un minuto.');

  const {data:invoice,error:dbError}=await admin.from('ayn_payment_requests').select(INVOICE_COLUMNS).eq('id',id).eq('user_id',userId).single();
  if(dbError||!invoice) return await reject(404,'Solicitud inexistente o no autorizada');
  if(invoice.status==='paid' && invoice.transaction_hash===hash) return respond(origin,200,'Pago ya confirmado',{confirmed:true,hash});
  if(invoice.status!=='pending') return await reject(409,'La solicitud no está pendiente');
  if(invoice.network!=='testnet') return await reject(409,'La red no coincide');
  if(!isWellFormedInvoice(invoice)) return await reject(422,'La solicitud tiene datos inválidos');

  let tx:Record<string,unknown>={};
  let records:unknown=null;
  try {
    tx=await horizonJson(`/transactions/${encodeURIComponent(hash)}`);
    if(tx.successful!==true || String(tx.hash||'').toLowerCase()!==hash) return await reject(422,'La transacción no está confirmada');
    if(!memoMatches(tx,invoice)) return await reject(422,'El memo no coincide');
    if(!isWithinWindow(tx.created_at,invoice.created_at,invoice.expires_at)) return await reject(422,'Pago fuera del periodo de validez');
    const page=await horizonJson(`/transactions/${encodeURIComponent(hash)}/operations?limit=200`);
    records=page?._embedded?.records;
  } catch(_error) {return await reject(503,'No se pudo verificar la red Stellar en este momento');}
  if(!anyOperationMatches(records,invoice,hash)) return await reject(422,'El activo, monto o destinatario no coincide');

  const {data:confirmed,error:confirmError}=await admin.rpc('ayn_confirm_payment',{
    p_request_id:id,p_transaction_hash:hash,p_confirmed_at:tx.created_at,
  });
  if(confirmError) return await reject(409,'La transacción ya se utilizó o no se pudo registrar');
  if(!confirmed) return await reject(409,'Esta solicitud ya fue procesada');
  return respond(origin,200,'Pago confirmado en la red Stellar Testnet',{confirmed:true,hash,confirmed_at:tx.created_at});
});
