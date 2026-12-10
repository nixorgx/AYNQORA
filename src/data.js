
import { isPublicKey, cleanAmount, makePaymentUri, makeMemo, assertSupportedAsset } from './utils.js';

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
    id:row.id, address:row.wallet_address,amount:amountFromRow(row),assetCode:row.asset_code,
    assetIssuer:row.asset_issuer || '',concept:row.concept || '',memo:row.memo,
    createdAt:row.created_at,expiresAt:row.expires_at,status:row.status,
    hash:row.transaction_hash||'',confirmedAt:row.confirmed_at||'',
  };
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
      const existing=check(await c.from('ayn_wallets').select('id').eq('user_id',userId).eq('public_key',address).limit(1));
      if(existing?.length)return existing;
      return check(await c.from('ayn_wallets').insert({user_id:userId,public_key:address,network:'testnet',kind:'watch_only'}).select('id'));
    },
    async removeWallet(userId,address) {
      const c=requireClient();return check(await c.from('ayn_wallets').delete().eq('user_id',userId).eq('public_key',address));
    },
    async getRequests(userId) {
      const c=requireClient();const rows=check(await c.from('ayn_payment_requests').select(REQUEST_COLUMNS).eq('user_id',userId).order('created_at',{ascending:false}).limit(200));
      return rows.map(fromRequestRow);
    },
    async createRequest(userId,{id,address,amount,assetCode,assetIssuer='',concept=''}) {
      const clean=cleanAmount(amount);
      if(!isPublicKey(address)||!clean) throw new Error('Dirección o monto inválidos.');
      assertSupportedAsset(assetCode,assetIssuer);
      const memo=makeMemo(id);
      makePaymentUri({address,amount:clean,assetCode,assetIssuer,memo});
      const c=requireClient();
      const row=check(await c.from('ayn_payment_requests').insert({
        id,user_id:userId,wallet_address:address,amount:clean,asset_code:assetCode,
        asset_issuer:assetIssuer,memo,concept:concept.slice(0,90),network:'testnet',status:'pending',
      }).select(REQUEST_COLUMNS).single());
      return fromRequestRow(row);
    },
    async verifyRequest(id,hash) {
      if(!/^[a-f0-9]{64}$/i.test(hash)) throw new Error('Ingresa un hash válido de Stellar Testnet.');
      const c=requireClient();
      const {data,error}=await c.functions.invoke('verify-payment',{body:{request_id:id,transaction_hash:hash.toLowerCase()}});
      if(error) throw new Error(data?.message || error.message || 'El servidor no pudo verificar el pago.');
      if(!data?.confirmed) throw new Error('La red no confirmó este pago.');
      return data;
    },
    async getBusiness(userId) {
      const c=requireClient();const rows=check(await c.from('ayn_businesses').select('business_name,description').eq('user_id',userId).limit(1));
      return rows?.[0] || null;
    },
    async saveBusiness(userId,{name,description=''}) {
      if(name.trim().length<2||name.trim().length>90) throw new Error('El comercio debe tener un nombre entre 2 y 90 caracteres.');
      const c=requireClient();
      const existing=check(await c.from('ayn_businesses').select('id').eq('user_id',userId).limit(1));
      return existing?.length
        ? check(await c.from('ayn_businesses').update({business_name:name.trim(),description:description.slice(0,500)}).eq('user_id',userId).select('id'))
        : check(await c.from('ayn_businesses').insert({user_id:userId,business_name:name.trim(),description:description.slice(0,500)}).select('id'));
    },
  };
}
