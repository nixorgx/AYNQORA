/**
 * AYNQORA local Testnet workspace. No user account, not an authentication system.
 * All stored data is non-secret and scoped only to this browser/device.
 * Blockchain confirmations are checked against Horizon when requested, but local
 * storage is user-editable and must NEVER be treated as an authoritative ledger.
 */
import { isPublicKey, cleanAmount, makePaymentUri, makeMemo, isTransactionHash } from './utils.js';
import { verifyTestnetPayment } from './stellar.js';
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
      requests:parsed.requests.filter(r=>r&&typeof r==='object'&&isPublicKey(r.address)&&cleanAmount(r.amount)&&r.network==='testnet').slice(0,MAX_REQUESTS),
      business:parsed.business&&typeof parsed.business.name==='string'?{business_name:parsed.business.name.slice(0,90)}:null,
    };
  } catch {return fallback;}
}
function safeSave(snapshot,storage=globalThis.localStorage) {
  fallback=snapshot;
  try {storage?.setItem(STORAGE_KEY,JSON.stringify(snapshot));}
  catch { /* Private browsing may block persistence; runtime still usable. */ }
}
export function createGuestStore({storage,fetcher}={}) {
  const load=()=>safeLoad(storage??globalThis.localStorage);
  const save=(state)=>safeSave(state,storage??globalThis.localStorage);
  return {
    async getWallet() {return load().address;},
    async saveWallet(_unused,address) {
      if(!isPublicKey(address))throw new Error('La dirección pública no tiene un formato válido.');
      const state=load();state.address=address;save(state);return address;
    },
    async removeWallet() {const state=load();state.address='';save(state);return true;},
    async getRequests() {return [...load().requests].sort((a,b)=>String(b.createdAt).localeCompare(String(a.createdAt)));},
    async createRequest(_unused,{id,address,amount,assetCode='XLM',assetIssuer='',concept=''}) {
      const value=cleanAmount(amount);
      if(!isPublicKey(address)||!value)throw new Error('La cuenta o el importe no es válido.');
      if(assetCode!=='XLM'||assetIssuer)throw new Error('Se admiten solicitudes en XLM de Stellar Testnet.');
      const state=load();
      if(state.requests.some(r=>r.id===id))throw new Error('Identificador duplicado.');
      if(state.requests.length>=MAX_REQUESTS)throw new Error('Se alcanzó el límite de 100 solicitudes locales.');
      const memo=makeMemo(id);
      makePaymentUri({address,amount:value,memo});
      const now=Date.now();
      const result={id,address,amount:value,assetCode:'XLM',assetIssuer:'',concept:String(concept).slice(0,90),memo,createdAt:new Date(now).toISOString(),expiresAt:new Date(now+7*86400000).toISOString(),status:'pending',network:'testnet',hash:'',confirmedAt:''};
      state.requests.unshift(result);save(state);
      return result;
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
    async saveBusiness(_unused,{name}) {
      const trimmed=String(name||'').trim();
      if(trimmed.length<2||trimmed.length>90)throw new Error('Indica un nombre de comercio de 2 a 90 caracteres.');
      const state=load();state.business={business_name:trimmed};save(state);return state.business;
    },
  };
}
