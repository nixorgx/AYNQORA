export const APP_PAGES = Object.freeze(['overview','requests','send','scan','transactions','wallet','business']);
export const AUTH_PAGES = Object.freeze(['login','register','forgot','reset']);

/**
 * Private app: only verified Supabase users. Testnet workspace: public guest tools,
 * not a login, never grants access to RLS-protected records or privileged APIs.
 */
export function resolvePage(hash='',hasVerifiedUser=false,authStatus='anonymous') {
  const path=String(hash).replace(/^#\/?/,'').split('?')[0];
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
