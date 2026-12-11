
import { isPublicKey, cleanAmount, makePaymentUri, makeMemo } from './utils.js';
import {requestWorkspace,validateBusinessProfile} from './business.js';

export function fromRequestRow(row) {
  return {
    id:row.id, workspace:requestWorkspace(row.workspace??'personal'), address:row.wallet_address,amount:String(row.amount),assetCode:row.asset_code,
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
      const c=requireClient();const rows=check(await c.from('ayn_payment_requests').select('*').eq('user_id',userId).eq('workspace',scope).order('created_at',{ascending:false}).limit(200));
      return rows.map(fromRequestRow);
    },
    async createRequest(userId,{id,address,amount,assetCode,assetIssuer='',concept='',workspace='personal'}) {
      const scope=requestWorkspace(workspace);
      const clean=cleanAmount(amount);
      if(!isPublicKey(address)||!clean) throw new Error('Dirección o monto inválidos.');
      const memo=makeMemo(id);
      makePaymentUri({address,amount:clean,assetCode,assetIssuer,memo});
      const c=requireClient();
      const row=check(await c.from('ayn_payment_requests').insert({
        id,user_id:userId,workspace:scope,wallet_address:address,amount:clean,asset_code:assetCode,
        asset_issuer:assetIssuer,memo,concept:concept.slice(0,90),network:'testnet',status:'pending',
      }).select('*').single());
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
      const c=requireClient();const rows=check(await c.from('ayn_businesses').select('business_name,description,category,wallet_address').eq('user_id',userId).limit(1));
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
