





import { isPublicKey, cleanAmount, makePaymentUri, makeMemo, isTransactionHash, assertSupportedAsset, normalizeExpiry } from './utils.js';
import { verifyTestnetPayment } from './stellar.js';
import {requestWorkspace,validateBusinessProfile,isBusinessConfigured} from './business.js';
const STORAGE_KEY='aynqora.testnet.workspace.v1';
const MAX_REQUESTS=100;
const fresh=()=>({address:'',requests:[],business:null});
let fallback=fresh();
function safeLoad(storage=globalThis.localStorage) {
  try {
    const raw=storage?.getItem(STORAGE_KEY);
    if (!raw) return fresh();
    const parsed=JSON.parse(raw);
    if (!parsed || !Array.isArray(parsed.requests)) return fresh();
    return {
      address:isPublicKey(parsed.address) ? parsed.address : '',
      requests:parsed.requests.filter(r=>r&&typeof r==='object'&&isPublicKey(r.address)&&cleanAmount(r.amount)&&r.network==='testnet'&&[undefined,'personal','business'].includes(r.workspace)).slice(0,MAX_REQUESTS*2),
      business:parsed.business&&typeof (parsed.business.business_name??parsed.business.name)==='string'?{business_name:(parsed.business.business_name??parsed.business.name).slice(0,90),description:String(parsed.business.description||'').slice(0,500),category:String(parsed.business.category||''),wallet_address:isPublicKey(parsed.business.wallet_address)?parsed.business.wallet_address:null}:null,
    };
  } catch {return fallback;}
}
function safeSave(snapshot,storage=globalThis.localStorage) {
  fallback=snapshot;
  try {storage?.setItem(STORAGE_KEY,JSON.stringify(snapshot));}
  catch {  }
}
export function createGuestStore({storage,fetcher}={}) {
  const load=()=>safeLoad(storage??globalThis.localStorage);
  const save=(state)=>safeSave(state,storage??globalThis.localStorage);
  return {
    async getWallet() {return load().address;},
    async saveWallet(_unused,address) {
      if(!isPublicKey(address))throw new Error('La dirección pública no tiene un formato válido.');
      const state=load();if(state.business?.wallet_address===address)throw new Error('La billetera del negocio debe ser distinta de la personal.');state.address=address;save(state);return address;
    },
    async removeWallet() {const state=load();state.address='';save(state);return true;},
    async getRequests(_unused,workspace='personal') {const scope=requestWorkspace(workspace);return load().requests.filter(r=>(r.workspace||'personal')===scope).map(r=>({...r,workspace:scope})).sort((a,b)=>String(b.createdAt).localeCompare(String(a.createdAt)));},
    async createRequest(_unused,{id,address,amount,assetCode='XLM',assetIssuer='',concept='',expiresAt='',workspace='personal'}) {
      const scope=requestWorkspace(workspace);
      const value=cleanAmount(amount);
      if(!isPublicKey(address)||!value)throw new Error('La cuenta o el importe no es válido.');
      assertSupportedAsset(assetCode,assetIssuer);
      const expiry=normalizeExpiry(expiresAt);
      const state=load();
      if(scope==='business'&&(!isBusinessConfigured(state.business)||state.business.wallet_address!==address))throw new Error('Configura tu negocio antes de cobrar.');
      if(scope==='personal'&&state.business?.wallet_address===address)throw new Error('La billetera del negocio debe ser distinta de la personal.');
      if(state.requests.some(r=>r.id===id))throw new Error('Identificador duplicado.');
      if(state.requests.filter(r=>(r.workspace||'personal')===scope).length>=MAX_REQUESTS)throw new Error('Se alcanzó el límite de 100 solicitudes locales.');
      const memo=makeMemo(id);
      makePaymentUri({address,amount:value,memo,assetCode,assetIssuer});
      const now=Date.now();
      const result={id,workspace:scope,address,amount:value,assetCode,assetIssuer,concept:String(concept).slice(0,90),memo,createdAt:new Date(now).toISOString(),expiresAt:expiry||new Date(now+7*86400000).toISOString(),status:'pending',network:'testnet',hash:'',confirmedAt:''};
      state.requests.unshift(result);save(state);
      return result;
    },
    async deleteRequest(_unused,id) {
      const state=load();
      const keep=state.requests.filter(r=>!(r.id===id&&r.status==='pending'));
      if(keep.length===state.requests.length)return false;
      state.requests=keep;save(state);return true;
    },
    async verifyRequest(id,hash) {
      const normalized=String(hash||'').toLowerCase();
      if(!isTransactionHash(normalized))throw new Error('El hash debe contener 64 caracteres hexadecimales.');
      const state=load();const request=state.requests.find(r=>r.id===id);
      if(!request)throw new Error('Solicitud local no encontrada.');
      if(request.status==='paid'&&request.hash===normalized)return {confirmed:true,hash:normalized};
      if(request.status!=='pending')throw new Error('La solicitud ya no está pendiente.');
      if(state.requests.some(r=>r.id!==id&&r.hash===normalized))throw new Error('Esta transacción ya se vinculó a otra solicitud en este navegador.');
      const proof=await verifyTestnetPayment(request,normalized,fetcher??globalThis.fetch);
      const latest=load();
      const next=latest.requests.find(r=>r.id===id);
      if(!next || next.status!=='pending')throw new Error('La solicitud cambió durante la verificación.');
      if(latest.requests.some(r=>r.id!==id&&r.hash===normalized))throw new Error('Transacción duplicada.');
      next.status='paid';next.hash=normalized;next.confirmedAt=proof.confirmedAt;
      save(latest);return {confirmed:true,hash:normalized,confirmedAt:proof.confirmedAt,localOnly:true};
    },
    async getBusiness() {return load().business;},
    async saveBusiness(_unused,profile) {
      const state=load();
      state.business=validateBusinessProfile(profile,[state.address,...state.requests.filter(r=>(r.workspace||'personal')==='personal').map(r=>r.address)],state.business);
      save(state);return state.business;
    },
  };
}
