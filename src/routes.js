import { isVirtualCardId } from './virtual-card.js';
export const APP_PAGES = Object.freeze(['overview','mainnet','receive','charge','requests','send','scan','transactions','wallet','business','card','profile']);
export const AUTH_PAGES = Object.freeze(['login','register','forgot','reset']);





export const UUID_PATTERN=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function resolvePage(hash='',hasVerifiedUser=false,authStatus='anonymous') {
  const path=String(hash).replace(/^#\/?/,'').split('?')[0];
  if(path==='terms')return {page:'terms',requested:null,guest:false};
  if(path.startsWith('pay/')) {
    // Public, no session required. A UUID is a stored payment request (pay page); an AYN-... id is a
    // virtual-card payment link. Anything else renders the pay page as "invalid link".
    const id=path.slice(4).replace(/\/+$/,'');
    if(UUID_PATTERN.test(id))return {page:'pay',requested:null,payId:id.toLowerCase()};
    if(isVirtualCardId(id.toUpperCase()))return {page:'pay-card',requested:null,guest:false};
    return {page:'pay',requested:null,payId:null};
  }
  if(path.startsWith('pay-wallet/')) return {page:'pay-wallet',requested:null,guest:false};
  if(path.startsWith('escrow/')) {
    // Public escrow ("cobro con garantia") page: viewable without a session; acting on it asks for one.
    const id=path.slice(7).replace(/\/+$/,'');
    return {page:'escrow',requested:null,escrowId:UUID_PATTERN.test(id)?id.toLowerCase():null};
  }
  if(path.startsWith('explore/') || path.startsWith('demo/')) {
    const requested=path.slice(path.indexOf('/')+1);
    return {page:APP_PAGES.includes(requested)&&requested!=='profile'?requested:'overview',requested:null,guest:true};
  }
  if(path.startsWith('app/')) {
    const requested=path.slice(4);
    const page=APP_PAGES.includes(requested)?requested:'overview';
    return {page:authStatus==='checking'?'auth-loading':hasVerifiedUser?page:'login',requested:page};
  }
  if(AUTH_PAGES.includes(path))return {page:hasVerifiedUser&&['login','register'].includes(path)?'overview':path,requested:null};
  return {page:'landing',requested:null};
}
