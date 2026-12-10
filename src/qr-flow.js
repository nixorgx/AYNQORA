import { isPublicKey } from './utils.js';
import { isVirtualCardId, virtualCardPayUrl } from './virtual-card.js';

export function walletPaymentUrl(address, origin='https://aynqora.vercel.app') {
  if(!isPublicKey(address)) throw new Error('Vincula una dirección Stellar válida para recibir pagos.');
  const url=new URL(origin);
  if(url.protocol!=='https:' && !(url.protocol==='http:' && ['localhost','127.0.0.1'].includes(url.hostname))) {
    throw new Error('El enlace de cobro requiere un origen seguro.');
  }
  return url.origin+'/#/pay-wallet/'+address;
}

export function parseWalletPaymentQr(value, origin='https://aynqora.vercel.app') {
  let url;
  try { url=new URL(String(value||'').trim()); }catch{return null;}
  const current=new URL(origin);
  if(url.protocol!=='https:' && !(url.protocol==='http:' && ['localhost','127.0.0.1'].includes(url.hostname)))return null;
  if(url.origin!==current.origin && url.origin!=='https://aynqora.vercel.app')return null;
  const match=/^#\/pay-wallet\/(G[A-Z2-7]{55})$/.exec(url.hash);
  return match&&isPublicKey(match[1])?match[1]:null;
}

export function receiveQrPayload({cardId='',address='',origin='https://aynqora.vercel.app'}={}) {
  if(isVirtualCardId(cardId))return {kind:'card',payload:virtualCardPayUrl(cardId,origin),label:cardId};
  if(isPublicKey(address))return {kind:'wallet',payload:walletPaymentUrl(address,origin),label:address};
  return null;
}

export function safeQrFilename(kind='payment') {
  const value=String(kind||'payment').toLowerCase().replace(/[^a-z0-9-]/g,'').slice(0,32);
  return 'aynqora-'+(value||'payment')+'-testnet.png';
}
