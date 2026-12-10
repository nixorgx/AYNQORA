export const APP_PAGES = Object.freeze(['overview','charge','requests','send','scan','transactions','wallet','business']);
export const AUTH_PAGES = Object.freeze(['login','register','forgot','reset']);





export const UUID_PATTERN=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function resolvePage(hash='',hasVerifiedUser=false,authStatus='anonymous') {
  const path=String(hash).replace(/^#\/?/,'').split('?')[0];
  if(path.startsWith('pay/')) {
    // Public, no session required. An invalid id still renders the pay page (as "invalid link").
    const id=path.slice(4).replace(/\/+$/,'');
    return {page:'pay',requested:null,payId:UUID_PATTERN.test(id)?id.toLowerCase():null};
  }
  if(path.startsWith('escrow/')) {
    // Public escrow ("cobro con garantia") page: viewable without a session; acting on it asks for one.
    const id=path.slice(7).replace(/\/+$/,'');
    return {page:'escrow',requested:null,escrowId:UUID_PATTERN.test(id)?id.toLowerCase():null};
  }
  if(path.startsWith('explore/') || path.startsWith('demo/')) {
    const requested=path.slice(path.indexOf('/')+1);
    return {page:APP_PAGES.includes(requested)?requested:'overview',requested:null,guest:true};
  }
  if(path.startsWith('app/')) {
    const requested=path.slice(4);
    const page=APP_PAGES.includes(requested)?requested:'overview';
    return {page:authStatus==='checking'?'auth-loading':hasVerifiedUser?page:'login',requested:page};
  }
  if(AUTH_PAGES.includes(path))return {page:hasVerifiedUser&&['login','register'].includes(path)?'overview':path,requested:null};
  return {page:'landing',requested:null};
}
