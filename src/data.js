
import { isPublicKey, cleanAmount, makePaymentUri, makeMemo, assertSupportedAsset, getUsdcIssuer, normalizeExpiry, USDC_CODE } from './utils.js';
import {requestWorkspace,validateBusinessProfile} from './business.js';

// ---- Escrow ("cobro con garantia", Trustless Work) ----
// The browser can only create a draft (RLS: verified wallet, status forced to 'draft') and cancel a draft via RPC.
// Every other status change is decided by /api/escrow-sync on the server.
export const ESCROW_COLUMNS='id,merchant_address,amount_text:amount::text,asset_code,asset_issuer,concept,status,contract_id,payer_address,expected_payer_address,funded_amount_text:funded_amount::text,expires_at,created_at,last_synced_at';
export const ESCROW_ACTIONS=Object.freeze(['deploy','fund','deliver','approve_release','dispute']);
// Client timeouts per route, just under each function's maxDuration in vercel.json (sync/action 30 s, submit 60 s).
// escrow-submit chains revalidation (12 s) + broadcast (12 s) + sync, so a 20 s client limit would give up while the
// server is still sending the signed transaction.
export const ESCROW_TIMEOUTS_MS=Object.freeze({'/api/escrow-action':28000,'/api/escrow-submit':58000,'/api/escrow-sync':28000});
export const ESCROW_TIMEOUT_CODE='escrow_timeout';
export const ESCROW_SUBMIT_TIMEOUT_CODE='submit_timeout';
export const SUBMIT_TIMEOUT_MESSAGE='La transacción firmada se envió, pero el servidor tardó en responder. Estamos comprobando el estado; actualiza en unos segundos.';
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function fromEscrowRow(row) {
  return {
    id:row.id,address:row.merchant_address,amount:amountFromRow(row),assetCode:row.asset_code,assetIssuer:row.asset_issuer,
    concept:row.concept||'',status:row.status,contractId:row.contract_id||'',payerAddress:row.payer_address||'',
    expectedPayerAddress:row.expected_payer_address||'',
    fundedAmount:typeof row.funded_amount_text==='string'?trimDecimal(row.funded_amount_text):'',
    expiresAt:row.expires_at,createdAt:row.created_at,lastSyncedAt:row.last_synced_at||'',
  };
}
/** POSTs to an /api/escrow-* endpoint with the Supabase access token. Throws Error(message) on failure. */
export async function callEscrowApi(path,token,body,fetcher=globalThis.fetch) {
  if(!['/api/escrow-action','/api/escrow-submit','/api/escrow-sync'].includes(path)) throw new Error('Ruta de escrow no válida.');
  if(!token) throw new Error('Inicia sesión para continuar.');
  let response;
  try {
    response=await fetcher(path,{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},
      body:JSON.stringify(body),signal:AbortSignal.timeout(ESCROW_TIMEOUTS_MS[path])});
  } catch(cause) {
    if(cause?.name==='TimeoutError'||cause?.name==='AbortError') {
      // The server may still be working: for a submit the signed transaction may already be on the network.
      const submit=path==='/api/escrow-submit';
      const error=new Error(submit?SUBMIT_TIMEOUT_MESSAGE:'El servidor tardó demasiado en responder. Intenta de nuevo.');
      error.code=submit?ESCROW_SUBMIT_TIMEOUT_CODE:ESCROW_TIMEOUT_CODE;
      throw error;
    }
    throw new Error('No se pudo conectar con el servidor. Intenta nuevamente.');
  }
  let data={};
  try { data=await response.json(); } catch { data={}; }
  if(!response.ok) {
    const error=new Error(typeof data?.message==='string'?data.message:'El servidor no pudo completar la operación.');
    error.status=response.status;error.code=typeof data?.code==='string'?data.code:'';
    throw error;
  }
  return {...data,httpStatus:response.status};
}

// PostgREST returns numeric(20,7) as a JSON number (float, may print as "1e-7").
// Request the exact decimal text with a cast and normalize it for display/URIs.
export const REQUEST_COLUMNS='*,amount_text:amount::text';
const DECIMAL_TEXT=/^\d+(?:\.\d+)?$/;
function trimDecimal(text) {
  return text.includes('.') ? text.replace(/0+$/,'').replace(/\.$/,'') : text;
}
export function amountFromRow(row) {
  if(typeof row.amount_text==='string' && DECIMAL_TEXT.test(row.amount_text)) return trimDecimal(row.amount_text);
  if(typeof row.amount==='string' && DECIMAL_TEXT.test(row.amount)) return trimDecimal(row.amount);
  if(typeof row.amount==='number' && Number.isFinite(row.amount) && row.amount>0) return trimDecimal(row.amount.toFixed(7));
  return String(row.amount ?? '');
}
export function fromRequestRow(row) {
  return {
    id:row.id, workspace:requestWorkspace(row.workspace??'personal'), address:row.wallet_address,amount:amountFromRow(row),assetCode:row.asset_code,
    assetIssuer:row.asset_issuer || '',concept:row.concept || '',memo:row.memo,
    createdAt:row.created_at,expiresAt:row.expires_at,status:row.status,
    hash:row.transaction_hash||'',confirmedAt:row.confirmed_at||'',
  };
}
// Postgres limits on ayn_payment_requests (20261211040000_payment_request_limits.sql) and the amount CHECK
// surface as raw error text; show a readable message instead. The strings are i18n keys.
export const REQUEST_RATE_LIMIT_MESSAGE='Has creado demasiadas solicitudes en poco tiempo. Espera unos minutos e inténtalo de nuevo.';
export const REQUEST_PENDING_LIMIT_MESSAGE='Tienes demasiadas solicitudes pendientes. Espera a que venzan o cancela algunas antes de crear otra.';
export const REQUEST_AMOUNT_LIMIT_MESSAGE='El monto supera el máximo permitido de 9999999999.';
export function friendlyRequestError(message) {
  const text=String(message||'');
  if(text.includes('ayn_payment_requests_amount_check')) return REQUEST_AMOUNT_LIMIT_MESSAGE;
  if(text.includes('ayn_request_rate_limited')) return REQUEST_RATE_LIMIT_MESSAGE;
  if(text.includes('ayn_request_pending_limit')) return REQUEST_PENDING_LIMIT_MESSAGE;
  return text;
}
export function createDataService(auth) {
  const client=auth.client;
  function requireClient() {if(!client) throw new Error('Conecta Supabase antes de guardar datos.');return client;}
  function check(result) {if(result.error)throw new Error(result.error.message||'Error de base de datos.');return result.data;}
  return {
    async getWallet(userId) {
      const c=requireClient();
      const rows=check(await c.from('ayn_wallets').select('public_key').eq('user_id',userId).order('created_at',{ascending:false}).limit(1));
      return rows?.[0]?.public_key || '';
    },
    async getWalletStatus(userId) {
      const c=requireClient();
      const rows=check(await c.from('ayn_wallets').select('public_key,verified_at').eq('user_id',userId).order('created_at',{ascending:false}).limit(1));
      return {address:rows?.[0]?.public_key || '',verifiedAt:rows?.[0]?.verified_at || ''};
    },
    async isWalletVerified(userId,address) {
      if(!isPublicKey(address)) return false;
      const c=requireClient();
      const rows=check(await c.from('ayn_wallets').select('verified_at').eq('user_id',userId).eq('public_key',address).limit(1));
      return Boolean(rows?.[0]?.verified_at);
    },
    async saveWallet(userId,address) {
      if(!isPublicKey(address)) throw new Error('Dirección pública no válida.');
      const c=requireClient();
      const profiles=check(await c.from('ayn_businesses').select('wallet_address').eq('user_id',userId).limit(1));
      if(profiles?.[0]?.wallet_address===address)throw new Error('La billetera del negocio debe ser distinta de la personal.');
      const existing=check(await c.from('ayn_wallets').select('id').eq('user_id',userId).eq('public_key',address).limit(1));
      if(existing?.length)return existing;
      return check(await c.from('ayn_wallets').insert({user_id:userId,public_key:address,network:'testnet',kind:'watch_only'}).select('id'));
    },
    async removeWallet(userId,address) {
      const c=requireClient();return check(await c.from('ayn_wallets').delete().eq('user_id',userId).eq('public_key',address));
    },
    async getRequests(userId,workspace='personal') {
      const scope=requestWorkspace(workspace);
      const c=requireClient();const rows=check(await c.from('ayn_payment_requests').select(REQUEST_COLUMNS).eq('user_id',userId).eq('workspace',scope).order('created_at',{ascending:false}).limit(200));
      return rows.map(fromRequestRow);
    },
    /** `expiresAt` (ISO date, optional) shortens the default 7-day lifetime: the POS uses 30 minutes. */
    async createRequest(userId,{id,address,amount,assetCode,assetIssuer='',concept='',expiresAt='',workspace='personal'}) {
      const scope=requestWorkspace(workspace);
      const clean=cleanAmount(amount);
      if(!isPublicKey(address)||!clean) throw new Error('Dirección o monto inválidos.');
      const expiry=normalizeExpiry(expiresAt);
      assertSupportedAsset(assetCode,assetIssuer);
      const memo=makeMemo(id);
      makePaymentUri({address,amount:clean,assetCode,assetIssuer,memo});
      const c=requireClient();
      const result=await c.from('ayn_payment_requests').insert({
        id,user_id:userId,workspace:scope,wallet_address:address,amount:clean,asset_code:assetCode,
        asset_issuer:assetIssuer,memo,concept:concept.slice(0,90),network:'testnet',status:'pending',
        ...(expiry?{expires_at:expiry}:{}),
      }).select(REQUEST_COLUMNS).single();
      if(result.error) throw new Error(friendlyRequestError(result.error.message)||'Error de base de datos.');
      return fromRequestRow(result.data);
    },
    /** Removes a request that is still pending (RLS only allows that); resolves false when it was no longer pending. */
    async deleteRequest(userId,id) {
      if(!userId||typeof id!=='string'||!id) throw new Error('Identificador no válido.');
      const c=requireClient();
      const rows=check(await c.from('ayn_payment_requests').delete().eq('id',id).eq('user_id',userId).eq('status','pending').select('id'));
      return Array.isArray(rows)&&rows.length>0;
    },
    async verifyRequest(id,hash) {
      if(!/^[a-f0-9]{64}$/i.test(hash)) throw new Error('Ingresa un hash válido de Stellar Testnet.');
      const c=requireClient();
      const {data,error}=await c.functions.invoke('verify-payment',{body:{request_id:id,transaction_hash:hash.toLowerCase()}});
      if(error) throw new Error(data?.message || error.message || 'El servidor no pudo verificar el pago.');
      if(!data?.confirmed) throw new Error('La red no confirmó este pago.');
      return data;
    },
    async getEscrowRequests(userId) {
      const c=requireClient();
      const rows=check(await c.from('ayn_escrow_requests').select(ESCROW_COLUMNS).eq('user_id',userId).order('created_at',{ascending:false}).limit(200));
      return rows.map(fromEscrowRow);
    },
    /**
     * Creates a draft. The id is generated by the database (gen_random_uuid) and returned; a client-supplied `id`
     * is ignored. `expectedPayerAddress` (optional) restricts who may pay: only that address can deploy and fund.
     */
    async createEscrowRequest(userId,{address,amount,concept='',expectedPayerAddress=''}) {
      const clean=cleanAmount(amount);
      if(!isPublicKey(address)||!clean) throw new Error('Dirección o monto inválidos.');
      if(Number(clean)>1000000) throw new Error('El monto máximo de un cobro con garantía es 1.000.000 USDC.');
      const payer=String(expectedPayerAddress||'').trim();
      if(payer&&(!isPublicKey(payer)||payer===address)) throw new Error('La billetera del pagador no es válida.');
      const issuer=getUsdcIssuer();
      assertSupportedAsset(USDC_CODE,issuer);
      const c=requireClient();
      // Only these columns are granted to clients; id/status/contract/payer keep their server-side defaults.
      const row=check(await c.from('ayn_escrow_requests').insert({
        user_id:userId,merchant_address:address,amount:clean,asset_code:USDC_CODE,asset_issuer:issuer,
        concept:String(concept).slice(0,90),network:'testnet',...(payer?{expected_payer_address:payer}:{}),
      }).select(ESCROW_COLUMNS).single());
      return fromEscrowRow(row);
    },
    async cancelEscrowRequest(id) {
      if(!UUID.test(String(id||''))) throw new Error('Identificador no válido.');
      const c=requireClient();
      const cancelled=check(await c.rpc('ayn_escrow_cancel',{p_id:id}));
      if(cancelled!==true) throw new Error('Este cobro ya no se puede cancelar.');
      return true;
    },
    /** Server builds the unsigned XDR: returns { intentId, unsignedXdr, txHash, expiresAt, contractId? }. */
    async requestEscrowAction(token,{escrowId,action,signer,reason,evidence},fetcher) {
      if(!ESCROW_ACTIONS.includes(action)) throw new Error('Acción no válida.');
      if(!UUID.test(String(escrowId||''))||!isPublicKey(signer)) throw new Error('Datos de la acción no válidos.');
      const body={escrowId,action,signer};
      if(action==='dispute') body.reason=String(reason||'').trim().slice(0,500);
      if(action==='deliver'&&evidence) body.evidence=String(evidence).trim().slice(0,500);
      return callEscrowApi('/api/escrow-action',token,body,fetcher);
    },
    async submitEscrowIntent(token,{intentId,signedXdr},fetcher) {
      if(!UUID.test(String(intentId||''))||typeof signedXdr!=='string'||!signedXdr) throw new Error('Transacción firmada no válida.');
      return callEscrowApi('/api/escrow-submit',token,{intentId,signedXdr},fetcher);
    },
    async syncEscrow(token,escrowId,fetcher) {
      if(!UUID.test(String(escrowId||''))) throw new Error('Identificador no válido.');
      return callEscrowApi('/api/escrow-sync',token,{escrowId},fetcher);
    },
    async getBusiness(userId) {
      const c=requireClient();const rows=check(await c.from('ayn_businesses').select('business_name,description,category,wallet_address,verified_at').eq('user_id',userId).limit(1));
      return rows?.[0] || null;
    },
    async saveBusiness(userId,profile) {
      const c=requireClient();
      const existing=check(await c.from('ayn_businesses').select('id,business_name,category,wallet_address').eq('user_id',userId).limit(1));
      const wallets=check(await c.from('ayn_wallets').select('public_key').eq('user_id',userId));
      const cards=check(await c.from('ayn_virtual_cards').select('wallet_address').eq('user_id',userId));
      const addresses=[...wallets.map(w=>w.public_key),...cards.map(w=>w.wallet_address)];
      const value=validateBusinessProfile(profile,addresses,existing?.[0]);
      const result=existing?.length
        ? check(await c.from('ayn_businesses').update(value).eq('user_id',userId).select('id'))
        : check(await c.from('ayn_businesses').insert({user_id:userId,...value}).select('id'));
      if(!result?.length)throw new Error('No se pudo guardar el negocio.');
      return result;
    },
  };
}
