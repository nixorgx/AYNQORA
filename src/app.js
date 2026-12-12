import { icon } from './icons.js';
import { BUSINESS_PERIODS, BUSINESS_STATUSES, businessRows, businessStatus, businessMetrics, businessWeek, formatUnits, businessCsv, BUSINESS_CATEGORIES, isBusinessConfigured, validateBusinessProfile } from './business.js';
import { createAvatarService, prepareAvatar } from './avatar.js';
import { createAuthService } from './auth.js';
import { resolvePage } from './routes.js';
import { fetchAccountSnapshot, fetchMainnetAccountSnapshot, verifyRequest as lookupConfirmedPayment } from './stellar.js';
import { readQrFromSource } from './qr-reader.js';
import { getLanguage, setLanguage, applyLanguage, localeOptions, i18n, localeTag, errorMessage } from './locale.js';
import { createDataService } from './data.js';
import { createGuestStore } from './demo-store.js';
import { connectTestnetWallet, sendTestnetPayment, checkTestnetSubmission } from './wallet.js';
import { createVirtualCardService, isVirtualCardId, formatVirtualCardId, virtualCardPayUrl, parseVirtualCardQr } from './virtual-card.js';
import { CARD_THEMES, isCardTheme, normalizeCardTheme, cardThemeInfo } from './card-themes.js';
import { requestTestnetFunding, waitForTestnetAccount } from './funding.js';
import { parseTestnetPaymentUri } from './qr.js';
import {parseMerchantQr,normalizeBob,requestSmartQuote,sampleMerchantQr,QR_ERRORS,QUOTE_ERROR} from './smart-qr.js';
import { walletPaymentUrl, parseWalletPaymentQr, receiveQrPayload, safeQrFilename } from './qr-flow.js';
import {
  isPublicKey, isTransactionHash, cleanAmount, formatAmount as localizedAmount, formatDate as localizedDate,
  shorten, escapeHtml as e, makePaymentUri, uniqueRequestId, makeMemo,
  explorerAccount, explorerTx,
} from './utils.js';

const app = document.querySelector('#app');
const toastNode = document.querySelector('#toast');
const auth = createAuthService(window.AYNQORA_CONFIG || {}, window.supabase);
const database = createDataService(auth);
const cards = createVirtualCardService(auth);
const avatars=createAvatarService(auth);
const guestStore = createGuestStore();
const activeStore = () => state.demo ? guestStore : database;
const canUseTools = () => state.demo || Boolean(state.user);
const activeUserId = () => state.demo ? null : state.user?.id;
const getWorkspacePath = () => state.demo ? 'explore' : 'app';
const workspaceUrl = (page='overview') => `#/${getWorkspacePath()}/${page}`;
const NAV = [
  ['overview','Resumen','home'],
  ['receive','Recibir QR','request'],
  ['requests','Solicitudes de cobro','request'],
  ['send','Enviar pago','send'],
  ['scan','Smart QR','scan'],
  ['transactions','Movimientos','activity'],
  ['wallet','Billetera','wallet'],
  ['card','Tarjeta virtual','card'],
];
const state = {
  route:'', demo:false, menu:false, activeRequest:null, account:'',
  snapshot:null, isLoading:false, error:'', isVerifying:'', requests:[],
  sendUri:'', sendDestination:'', sendAmount:'', sendMemo:'', sendConfirmed:null, sendError:'', sending:false, business:null, dataLoading:false, scanning:false,
  smart:{direction:'pay',mode:'sandbox',amount:'',merchant:null,quote:null,error:'',busy:false,sample:false},
  locale:getLanguage(), publicLookup:'', publicSnapshot:null, publicLoading:false, publicError:'',
  user:null, authStatus:auth.available?'checking':(auth.configured?'unavailable':'unconfigured'),
  authBusy:false, authError:'', authInfo:'', returnTo:'overview', recovering:false,
  fundingBusy:false, fundingMessage:'', fundingError:'',
  virtualCard:null,cardLoading:false,cardIssueBusy:false,cardError:'',cardTheme:'original',cardThemeBusy:false,cardThemePickerOpen:false,
  cardResolveId:'',cardResolveBusy:false,cardResolveError:'',resolvedCard:null,cardPayAmount:'',sendCardId:'',recipientCard:null,recipientPhoto:'',recipientName:'',recipientLookupBusy:false,
  businessRequests:[],businessLoaded:false,businessLoadError:'',businessPeriod:'all',businessStatus:'all',businessQuery:'',businessSearchDraft:'',businessDraft:{amount:'',concept:''},businessProfileOpen:false,businessBusy:false,businessProfileDraft:null,businessRefreshBusy:false,businessAutoId:'',
  requestBusy:false,avatarUrl:'',avatarBusy:false,avatarError:'',avatarSharing:false,avatarSharingLoaded:false,avatarSharingBusy:false,publicName:'',profileNameDraft:null,profileNameBusy:false,profileError:'',profileLoading:false,
};
// Keep only a public transaction hash and its time bound, not signed XDR or keys.
// Scoped by source wallet; survives a reload in the same tab.
const pendingTransfers=new Map();
const pendingKey=address=>'aynqora_pending_testnet_'+address;
function getPendingTransfer(address=state.account){
  if(!isPublicKey(address))return null;
  if(pendingTransfers.has(address))return pendingTransfers.get(address);
  try{const value=JSON.parse(globalThis.sessionStorage?.getItem(pendingKey(address))||'null');if(isTransactionHash(value?.hash)){pendingTransfers.set(address,value);return value;}}catch{}
  return null;
}
function setPendingTransfer(address,pending){
  if(pending)pendingTransfers.set(address,pending);else pendingTransfers.delete(address);
  try{if(pending)globalThis.sessionStorage?.setItem(pendingKey(address),JSON.stringify(pending));else globalThis.sessionStorage?.removeItem(pendingKey(address));}catch{}
}
let toastTimer;
let toastMessage='';
let lastFocused = null;
const formatAmount=(value,min=2,max=7)=>localizedAmount(value,min,max,localeTag(state.locale));
const formatDate=(value)=>localizedDate(value,localeTag(state.locale));

function notify(message) {
  toastMessage=message;
  toastNode.textContent = i18n(message,state.locale);
  toastNode.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {toastMessage='';toastNode.classList.remove('show');}, 3600);
}

async function loadVirtualCard(user) {
  try {
    const card = await cards.getCard(user.id);
    if(state.user?.id===user.id && !state.demo) {state.virtualCard=card;state.cardTheme=normalizeCardTheme(card?.theme);state.cardError='';}
  } catch(err) {
    if(state.user?.id===user.id && !state.demo) state.cardError=errorMessage(err,'No se pudo cargar tu tarjeta.');
  } finally {
    if(state.user?.id===user.id && !state.demo) {state.cardLoading=false;render();}
  }
}
async function issueVirtualCard() {
  if(!state.user || state.demo || state.cardLoading || state.cardIssueBusy || state.virtualCard || !isPublicKey(state.account))return;
  const userId=state.user.id,address=state.account,theme=normalizeCardTheme(state.cardTheme);
  if(!confirm(i18n('Emite la tarjeta solo para una dirección que controles. Quedará vinculada permanentemente a esa dirección y no podrás emitir otra. ¿Quieres emitirla?',state.locale)))return;
  state.cardIssueBusy=true;state.cardError='';render();
  try {
    const card=await cards.issueCard(userId,address,theme);
    if(state.user?.id===userId && !state.demo) {
      state.virtualCard=card;state.cardTheme=normalizeCardTheme(card.theme);
      notify('Tu tarjeta virtual está lista. Puedes compartir su identificador público.');
    }
  }catch(err){
    if(state.user?.id===userId && !state.demo)state.cardError=errorMessage(err,'No se pudo emitir la tarjeta.');
  }finally {state.cardIssueBusy=false;render();}
}
async function selectCardTheme(theme) {
  if(!isCardTheme(theme)||state.cardThemeBusy||state.cardLoading)return;
  if(state.cardTheme===theme)return;
  const previous=state.cardTheme;
  const userId=state.user?.id;
  const originalCard=state.virtualCard;
  state.cardTheme=theme;state.cardError='';
  if(!originalCard||state.demo||!userId){render();return;}
  state.cardThemeBusy=true;render();
  try{
    const updated=await cards.updateCardTheme(userId,theme);
    if(state.user?.id!==userId||state.virtualCard?.public_id!==originalCard.public_id)return;
    if(updated.public_id!==originalCard.public_id||updated.wallet_address!==originalCard.wallet_address){
      throw new Error('No se pudo verificar la identidad de la tarjeta.');
    }
    state.virtualCard=updated;
    notify('Diseño guardado. Tu AYNQORA ID sigue siendo el mismo.');
  }catch(err){
    if(state.user?.id===userId&&state.virtualCard?.public_id===originalCard.public_id){
      state.cardTheme=previous;
      state.cardError=errorMessage(err,'No se pudo guardar tu diseño.');
    }
  }finally{state.cardThemeBusy=false;render();}
}
let recipientEpoch=0,cardLinkEpoch=0;
function clearRecipient(){
  recipientEpoch++;state.recipientCard=null;state.recipientPhoto='';state.recipientName='';state.recipientLookupBusy=false;
}
function currentCardLink(){return String(location.hash||'').startsWith('#/pay/')?String(location.hash).slice(6).split('?')[0].toUpperCase():'';}
function recipientVisible(card){
  if(!card)return false;
  if(state.route==='pay-card')return currentCardLink()===card.public_id;
  return state.route==='send'&&state.sendDestination.trim().toUpperCase()===card.wallet_address;
}
async function fetchRecipientPhoto(card){
  if(!state.user||state.demo||!card||!recipientVisible(card))return;
  const epoch=recipientEpoch,userId=state.user.id;
  const {photo,publicName}=await avatars.readRecipientProfile(card);
  if(epoch!==recipientEpoch||state.user?.id!==userId||state.demo||!recipientVisible(card)||state.recipientCard?.public_id!==card.public_id||state.recipientCard.wallet_address!==card.wallet_address)return;
  if(state.recipientPhoto===photo&&state.recipientName===publicName)return;
  state.recipientPhoto=photo;state.recipientName=publicName;
  const focused=document.activeElement,field=focused?.id;
  const selection=['send-card-id','send-dest','send-amount','send-memo','card-pay-amount'].includes(field)?[focused.selectionStart,focused.selectionEnd]:null;
  render();
  if(selection){const input=document.querySelector('#'+field);input?.focus?.({preventScroll:true});if(selection[0]!==null&&selection[1]!==null)input?.setSelectionRange?.(...selection);}
}
function selectRecipient(card){
  clearRecipient();
  if(!card)return;
  state.recipientCard={public_id:card.public_id,wallet_address:card.wallet_address};
  void fetchRecipientPhoto(state.recipientCard);
}
function recipientMarkup(card,address){
  if(!card||card.wallet_address!==address)return '';
  const matched=state.user&&!state.demo&&state.recipientCard?.public_id===card.public_id&&state.recipientCard.wallet_address===address;
  const photo=matched?state.recipientPhoto:'',name=matched?state.recipientName:'';
  return `<div class="recipient-profile" data-recipient-profile><div class="recipient-avatar">${photo?`<img src="${e(photo)}" alt="Foto de perfil del destinatario" width="56" height="56">`:icon('wallet',24)}</div><div class="recipient-profile-info"><strong>Perfil AYNQORA encontrado</strong>${name?`<span class="recipient-public-name" translate="no">${e(name)}</span>`:''}<code translate="no">${e(formatVirtualCardId(card.public_id))}</code></div></div>`;
}
function invalidateSendReview(){
  state.sendUri='';state.sendConfirmed=null;state.sendError='';
  document.querySelector('.transfer-review')?.remove?.();
}
function clearVisibleRecipient(){
  clearRecipient();document.querySelectorAll?.('[data-recipient-profile]')?.forEach(el=>el.remove());
}
async function loadPublicCardLink() {
  const hash=String(location.hash||'');
  if(!hash.startsWith('#/pay/')) return;
  const id=hash.slice(6).split('?')[0].toUpperCase();
  const epoch=++cardLinkEpoch;
  clearRecipient();state.cardPayAmount='';state.cardResolveId=id;state.cardResolveBusy=false;state.cardResolveError='';state.resolvedCard=null;
  if(!isVirtualCardId(id)) {
    state.cardResolveError='Este número AYNQORA no es válido.';
    render();return;
  }
  state.cardResolveBusy=true;render();
  try {
    const result=await cards.resolveCard(id);
    if(epoch===cardLinkEpoch&&currentCardLink()===id) {
      state.resolvedCard=result;if(result)selectRecipient(result);
      if(!result)state.cardResolveError='No existe una tarjeta con ese identificador.';
    }
  }catch(err){
    if(epoch===cardLinkEpoch&&currentCardLink()===id)state.cardResolveError=errorMessage(err,'No se pudo consultar la tarjeta.');
  }finally {
    if(epoch===cardLinkEpoch&&currentCardLink()===id) {state.cardResolveBusy=false;render();}
  }
}
async function loadUserData() {
  const currentUser=state.user;
  if (!currentUser) return;
  state.dataLoading=true;state.cardLoading=true;state.cardError='';render();
  void loadVirtualCard(currentUser);
  try {
    const [wallet, requests, business, businessRequests] = await Promise.all([
      database.getWallet(currentUser.id),database.getRequests(currentUser.id,'personal'),database.getBusiness(currentUser.id),database.getRequests(currentUser.id,'business'),
    ]);
    if(state.user?.id!==currentUser.id||state.demo)return;
    state.account = isPublicKey(wallet) ? wallet : '';
    state.requests = requests;
    state.business = business;state.businessRequests=businessRequests;state.businessLoaded=true;state.businessLoadError='';
    if(state.account) void refreshAccount(state.account);
  } catch(err) {
    if(state.user?.id===currentUser.id&&!state.demo){state.error=errorMessage(err,'No se pudo cargar la información privada.');state.businessLoadError=state.error;}
  } finally {state.dataLoading=false;render();}
}
function clearAvatar(){if(state.avatarUrl)URL.revokeObjectURL(state.avatarUrl);state.avatarUrl='';}
let avatarGeneration=0;
async function loadAvatar(user){
  const generation=++avatarGeneration;
  state.profileLoading=true;state.profileError='';
  const [photo,profile]=await Promise.allSettled([avatars.read(user.id),avatars.getProfile(user.id)]);
  if(state.user!==user||state.demo)return;
  if(generation===avatarGeneration&&photo.status==='fulfilled'){clearAvatar();if(photo.value)state.avatarUrl=URL.createObjectURL(photo.value);}
  if(profile.status==='fulfilled'){
    state.avatarSharing=profile.value.shareWithPayers;state.avatarSharingLoaded=true;state.publicName=profile.value.publicName;
  }else{state.profileError='No se pudo cargar el perfil.';}
  state.profileLoading=false;render();
}
async function savePublicName(value){
  if(!state.user||state.demo||!state.avatarSharingLoaded||state.profileNameBusy||state.profileLoading)return;
  const user=state.user;state.profileNameBusy=true;state.profileNameDraft=value;state.profileError='';render();
  try{
    const name=await avatars.setPublicName(user.id,value);
    if(state.user!==user||state.demo)return;
    state.publicName=name;state.profileNameDraft=null;notify('Perfil actualizado.');
  }catch(err){if(state.user===user&&!state.demo)state.profileError=errorMessage(err,'No se pudo guardar el perfil.');}
  finally{if(state.user===user&&!state.demo){state.profileNameBusy=false;render();}}
}
async function changeAvatarSharing(enabled){
  if(!state.user||state.demo||state.avatarSharingBusy||!state.avatarSharingLoaded)return;
  const id=state.user.id;state.avatarSharingBusy=true;state.avatarError='';render();
  try{await avatars.setSharing(id,enabled);if(state.user?.id===id){state.avatarSharing=enabled;notify('Preferencia de foto guardada.');}}
  catch(err){if(state.user?.id===id)state.avatarError=errorMessage(err,'No se pudo guardar la preferencia de foto.');}
  finally{if(state.user?.id===id){state.avatarSharingBusy=false;render();}}
}
async function changeAvatar(file,remove=false){
  if(!state.user||state.avatarBusy)return;
  const id=state.user.id,generation=++avatarGeneration;state.avatarBusy=true;state.avatarError='';render();
  try{
    const photo=remove?null:await prepareAvatar(file);
    if(state.user?.id!==id||generation!==avatarGeneration)return;
    if(remove)await avatars.remove(id);else await avatars.save(id,photo);
    if(state.user?.id!==id||generation!==avatarGeneration)return;
    clearAvatar();if(photo)state.avatarUrl=URL.createObjectURL(photo);
    notify(remove?'Foto de perfil eliminada.':'Foto de perfil actualizada.');
  }catch(err){if(state.user?.id===id&&generation===avatarGeneration)state.avatarError=errorMessage(err,'No se pudo actualizar la foto de perfil.');}
  finally{if(state.user?.id===id&&generation===avatarGeneration){state.avatarBusy=false;render();}}
}
function forgetUserData() {
  resetSmartQr();
  stopBusinessWatch();state.businessPeriod='all';state.businessStatus='all';state.businessQuery='';state.businessSearchDraft='';state.businessDraft={amount:'',concept:''};state.businessProfileDraft=null;state.businessProfileOpen=false;state.businessBusy=false;state.businessRefreshBusy=false;state.businessRequests=[];state.businessLoaded=false;state.businessLoadError='';
  ++avatarGeneration;clearAvatar();state.avatarBusy=false;state.avatarError='';state.avatarSharing=false;state.avatarSharingLoaded=false;state.avatarSharingBusy=false;state.publicName='';state.profileNameDraft=null;state.profileNameBusy=false;state.profileError='';state.profileLoading=false;clearRecipient();state.sendCardId='';
  state.account = ''; state.requests = []; state.snapshot = null;state.isVerifying='';
  state.error = ''; state.sendUri = ''; state.activeRequest = null; state.business=null; state.sendConfirmed=null;state.sendError='';
  state.fundingBusy=false;state.fundingMessage='';state.fundingError='';state.requestBusy=false;
  state.virtualCard=null;state.cardLoading=false;state.cardIssueBusy=false;state.cardError='';state.cardTheme='original';state.cardThemeBusy=false;state.cardThemePickerOpen=false;
}
function assignUser(user) {
  if (user && state.user?.id === user.id) { state.authStatus='authenticated'; return; }
  forgetUserData();
  state.user = user || null;
  state.authStatus = user ? 'authenticated' : 'anonymous';
  if (user) {void loadUserData();void loadAvatar(user);}
}
function userLabel() { return state.demo?i18n('visitante',state.locale):e(state.user?.email?state.user.email.split('@')[0].slice(0,32):i18n('Mi cuenta',state.locale)); }

function logo() {return `<img class="logo-img" src="./assets/aynqora-original-mark.png" alt="Isotipo original de AYNQORA" /><span class="logo-word">AYNQORA</span>`;}
function route() {
  const resolved = resolvePage(location.hash, Boolean(state.user), state.authStatus);
  state.demo = resolved.guest === true;
  if (resolved.requested) state.returnTo = resolved.requested;
  return resolved.page;
}
function viewUrl(page) {return page === 'landing' ? '#/' : ['login','register','forgot','reset','terms'].includes(page) ? `#/${page}` : workspaceUrl(page);}
function avatarMarkup(){return state.avatarUrl?`<img class="avatar-photo" src="${e(state.avatarUrl)}" alt="Foto de perfil">`:e((state.user?.email||'U')[0].toUpperCase());}
function avatarControls(){return state.user&&!state.demo?`<section class="profile-photo-panel"><div class="profile-avatar-large user-avatar">${avatarMarkup()}</div><div class="profile-photo-content"><strong>Foto de perfil</strong><p class="tiny">Añade una imagen. Al cambiarla, la anterior se reemplaza sin guardar versiones.</p><label class="btn btn-outline btn-small profile-upload ${state.avatarBusy?'disabled':''}">${state.avatarBusy?'Procesando...':state.avatarUrl?'Cambiar foto':'Añadir foto'}<input id="profile-photo-input" type="file" accept="image/jpeg,image/png,image/webp" ${state.avatarBusy?'disabled':''}></label>${state.avatarUrl?`<button type="button" class="btn btn-ghost btn-small" data-action="remove-avatar" ${state.avatarBusy?'disabled':''}>Eliminar foto</button>`:''}${state.avatarSharingLoaded?`<label class="avatar-visibility"><input id="avatar-sharing" type="checkbox" ${state.avatarSharing?'checked':''} ${state.avatarSharingBusy?'disabled':''}><span>Mostrar mi foto al recibir pagos</span></label><p class="tiny">Solo usuarios con sesión iniciada que encuentren tu AYNQORA ID podrán ver tu foto. Puedes desactivarlo cuando quieras.</p>`:'' }${state.avatarError?`<p class="tiny" role="alert">${e(state.avatarError)}</p>`:''}</div></section>`:'';}
function header() {
  const commercial=state.route==='business';
  return `<header class="site-header">
    <div class="header-inner">
      <button type="button" class="icon-button" id="menu-trigger" data-action="toggle-menu" aria-label="Abrir menú" aria-expanded="${state.menu}" aria-controls="site-menu">${icon('menu',23)}</button>
      <span class="header-divider" aria-hidden="true"></span>
      <a class="logo-link" href="${commercial?workspaceUrl('business'):'#/' }" aria-label="AYNQORA, inicio">${logo()}${commercial?'<span class="business-brand-tag">BUSINESS</span>':''}</a>
      <div class="header-spacer"></div>
      <label class="lang-control" aria-label="Idioma"><span class="lang-icon">${icon('globe',16)}</span><select id="language-select" name="language" aria-label="Idioma">${localeOptions(state.locale)}</select></label>
      ${state.demo ? `<span class="network-pill"><span class="live-dot"></span> Stellar Testnet</span><div class="header-actions"><a class="btn btn-outline btn-small" href="#/">Volver al sitio</a><a class="btn btn-primary btn-small" href="${commercial?workspaceUrl('overview'):'#/explore/wallet'}">${commercial?'Volver a personal':'Abrir billetera'}</a></div>` : state.user ? `<span class="network-pill"><span class="live-dot"></span> Stellar Testnet</span>
        <div class="user-summary"><a class="user-avatar" href="#/app/profile" aria-label="Mi perfil">${avatarMarkup()}</a><a class="user-email profile-header-link" href="#/app/profile">Mi perfil</a></div>
        <div class="header-actions"><a class="btn btn-outline btn-small" href="#/app/overview">${commercial?'Volver a personal':'Mi panel'}</a><button type="button" class="btn btn-ghost btn-small" data-action="signout">Salir ${icon('back',16)}</button></div>` : `<div class="header-actions"><a class="btn btn-outline btn-small" href="#/login">Iniciar sesión</a><a class="btn btn-primary btn-small" href="#/explore/overview">Explorar plataforma ${icon('arrow',16)}</a></div>`}
    </div>
  </header>`;
}
function drawer() {
  if (!state.menu) return '';
  const commercial=state.route==='business';
  const items = canUseTools()
    ? commercial?[['business','Panel comercial','store']]:[['landing','Sitio público','home'],...NAV,...(state.user&&!state.demo?[['profile','Mi perfil','user']]:[])]
    : [['landing','Inicio','home'],['login','Iniciar sesión','wallet'],['register','Crear cuenta','plus']];
  return `<div class="drawer-shade" data-action="close-menu"></div><aside id="site-menu" class="drawer" role="dialog" aria-modal="true" aria-label="Menú de navegación">
    <div class="drawer-top"><a class="logo-link" href="#/">${logo()}</a><button class="icon-button" type="button" data-action="close-menu" aria-label="Cerrar menú">${icon('close')}</button></div>
    <nav class="drawer-nav" aria-label="Menú principal">
      ${items.map(([page,label,ico],index) => `${canUseTools() && index===1?'<div class="drawer-sep"></div>':''}<a class="nav-link ${state.route===page?'active':''}" href="${viewUrl(page)}" data-nav="true" ${state.route===page?'aria-current="page"':''}>${icon(ico,20)}${label}</a>`).join('')}
      ${state.demo ? `<div class="drawer-sep"></div><a class="nav-link" href="#/">${icon('back',20)} Volver al sitio</a>` : state.user ? `<div class="drawer-sep"></div><button type="button" class="nav-link" data-action="signout">${icon('back',20)} Cerrar sesión</button>` : ''}
      <a class="nav-link ${state.route==='terms'?'active':''}" href="#/terms" data-nav="true" ${state.route==='terms'?'aria-current="page"':''}>${icon('request',20)} Términos y condiciones</a>
      ${canUseTools()?`<div class="drawer-sep"></div><a class="nav-link business-switch" href="${workspaceUrl(commercial?'overview':'business')}" data-nav="true">${icon(commercial?'home':'store',20)}${commercial?'VOLVER A PERSONAL':'CAMBIAR A BUSSINES'}</a>`:'' }
    </nav>
  </aside>`;
}
function footer() {
  return `<footer class="footer"><div class="container footer-inner"><a class="logo-link" href="#/">${logo()}</a><p>AYNQORA &middot; Pagos sobre Stellar</p><div class="footer-links"><a href="#/terms">Términos y condiciones</a><a href="https://developers.stellar.org/" target="_blank" rel="noopener noreferrer">Documentacion Stellar ${icon('external',14)}</a></div></div></footer>`;
}
const termsSections=[
  [
    "Alcance y red de prueba",
    "AYNQORA es un prototipo de cobros, pagos y consulta de operaciones sobre Stellar. Las transferencias, solicitudes, tarjetas virtuales y fondos de prueba operan en Stellar Testnet. Los activos de Testnet no tienen valor monetario y la red puede reiniciarse. La consulta de Stellar Mainnet es de solo lectura: no habilita pagos ni vincula una billetera para transferencias en esa red."
  ],
  [
    "Billeteras y seguridad",
    "AYNQORA no custodia tus claves privadas. Introduce únicamente direcciones públicas Stellar (G...). No compartas claves secretas (S...), contraseñas ni frases de recuperación. Consultar o vincular una dirección pública no acredita la propiedad de la cuenta ni permite mover sus fondos. La firma de las transferencias requiere una billetera compatible, como Varial. Revisa la red, el destinatario, el importe, el memo y la comisión antes de autorizar."
  ],
  [
    "Transferencias y comprobantes",
    "Las solicitudes de cobro no equivalen a pagos recibidos. La confirmación se comprueba en Stellar. Una operación pendiente o con resultado desconocido debe verificarse antes de repetir el envío. AYNQORA no puede revertir una transacción confirmada en la red. Los negocios deben comprobar el cobro antes de entregar un producto; los cobros de prueba no constituyen ingresos monetarios reales. Las estadísticas solo reflejan los registros disponibles en la aplicación."
  ],
  [
    "Tarjeta virtual e identidad",
    "AYNQORA ID es un identificador de pago, no una tarjeta bancaria. Se emite una sola tarjeta por cuenta y su identificador y dirección receptora permanecen fijos. Elige una dirección que controles. Cambiar la billetera del panel no modifica el destino de la tarjeta ya emitida. El código secreto adicional no está habilitado. El nombre y la fotografía del perfil ayudan a reconocer al destinatario, pero no certifican su identidad ni su propiedad de la billetera."
  ],
  [
    "Datos personales y privacidad",
    "Las cuentas registradas utilizan Supabase para la autenticación y el almacenamiento de perfiles, direcciones vinculadas, solicitudes, tarjetas y datos comerciales. El correo de acceso no se comparte en la búsqueda de destinatarios. El nombre público es opcional y puede ocultarse dejándolo vacío. La foto se comparte con usuarios autenticados que encuentren tu tarjeta solo si activas esa preferencia. Puedes cambiar o eliminar la foto; se mantiene un único archivo de perfil vigente. Las operaciones publicadas en Stellar y las direcciones de la red son consultables públicamente. No es posible garantizar que terceros eliminen información que ya hayan recibido."
  ],
  [
    "Acceso público y herramientas",
    "Los datos del modo de exploración se conservan en el navegador y pueden perderse al borrar su almacenamiento. Las imágenes de QR se procesan en el dispositivo y la cámara requiere autorización. Friendbot permite activar cuentas nuevas en Testnet; no recarga cuentas ya activas. AYNQORA depende de servicios externos, incluida la red Stellar, y su disponibilidad puede variar. Utiliza este prototipo únicamente para pruebas y no para pagos de bienes o servicios con valor real."
  ]
];
function termsPage(){
  return `${pageHeader('Información sobre el servicio','Términos y condiciones','Lee estas condiciones para conocer el alcance del servicio, sus funciones y el tratamiento de tus datos.')}<article class="card panel terms-document" aria-label="Términos y condiciones"><p class="terms-version">Versión de prueba · AYNQORA</p>${termsSections.map(([title,body])=>`<section><h2>${e(title)}</h2><p>${e(body)}</p></section>`).join('')}<div class="terms-actions"><a class="btn btn-outline btn-small" href="${state.user?'#/app/overview':'#/'}">${icon('back',16)} Volver a AYNQORA</a></div></article>`;
}
function landing() {
  return `<main class="main public-main">
    <section class="hero"><div class="container hero-grid">
      <div class="hero-copy">
        <span class="tag">${icon('globe',16)} Pagos digitales, conexiones reales</span>
        <h1>Tus pagos,<span>sin fronteras.</span></h1>
        <p class="hero-description">AYNQORA es una plataforma que simplifica cómo las personas y los negocios solicitan, envían y verifican pagos utilizando la red Stellar.</p>
        <div class="hero-actions"><a class="btn btn-primary" href="${state.user?'#/app/overview':'#/explore/overview'}">${state.user?'Ir a mi panel':'Explorar AYNQORA'} ${icon('arrow',19)}</a><button class="btn btn-outline" type="button" data-action="scroll-how">Descubre cómo funciona ${icon('arrow',17)}</button></div>
        <div class="hero-facts"><span>${icon('check',17)} Flujo de cobro intuitivo</span><span>${icon('check',17)} Operaciones verificables</span><span>${icon('check',17)} Pagos con Stellar</span></div>
      </div>
      <div class="hero-stage" aria-label="Vista ilustrativa del proceso de cobro">
        <div class="big-blob"></div><div class="hero-demo">
          <div class="demo-top"><span class="brand-mini"><img src="./assets/aynqora-original-mark.png" alt="" width="36" height="32" /> AYNQORA</span><span class="tag">${icon('shield',14)} Stellar Testnet</span></div>
          <div class="demo-accent"><p class="hero-demo-label">Tu centro de pagos</p><h3>Una forma más clara<br>de mover valor.</h3><p class="hero-demo-sub">Crea solicitudes, compártelas y comprueba el pago desde un mismo lugar.</p></div>
          <div class="demo-steps"><div class="demo-step">${icon('request',23)} Solicita</div><div class="demo-step">${icon('send',23)} Comparte</div><div class="demo-step">${icon('check',23)} Verifica</div></div>
          <p class="demo-caption">Solicitudes · Billeteras · Confirmaciones</p>
        </div><div class="float-note"><span class="tag confirmed">${icon('check',14)} Diseñado para comercios</span><strong>Una experiencia sencilla</strong></div>
      </div>
    </div></section>
    <section class="section" id="funciones"><div class="container">
      <div class="section-heading"><span class="kicker">Qué puedes hacer</span><h2>Todo lo importante, en un solo lugar.</h2><p>Herramientas pensadas para simplificar cobros y transferencias sin complicar la experiencia.</p></div>
      <div class="feature-grid">
        <article class="card feature"><div class="feature-icon">${icon('request',26)}</div><h3>Solicita pagos</h3><p>Crea solicitudes de cobro con un importe, un concepto y un enlace o código QR compatible con Stellar.</p><a class="text-link" href="${state.user?'#/app/receive':'#/explore/receive'}">${state.user?'Ir a cobros':'Solicitar un pago'} ${icon('arrow',16)}</a></article>
        <article class="card feature"><div class="feature-icon">${icon('send',26)}</div><h3>Envía con control</h3><p>Prepara una transferencia y revisa sus detalles en una billetera compatible antes de autorizarla.</p><a class="text-link" href="${state.user?'#/app/send':'#/explore/send'}">${state.user?'Ir a envíos':'Conocer el producto'} ${icon('arrow',16)}</a></article>
        <article class="card feature"><div class="feature-icon">${icon('activity',26)}</div><h3>Verifica transacciones</h3><p>Consulta actividad y saldos publicados en Stellar Testnet; revisa operaciones confirmadas mediante su identificador.</p><a class="text-link" href="${state.user?'#/app/transactions':'#/explore/transactions'}">${state.user?'Ver movimientos':'Explorar AYNQORA'} ${icon('arrow',16)}</a></article>
      </div>
    </div></section>
    <section class="section how-section" id="como-funciona"><div class="container">
      <div class="section-heading"><span class="kicker">Cómo funciona</span><h2>De la solicitud al comprobante.</h2><p>Un proceso directo para personas y negocios que quieren comprender cada operación.</p></div>
      <div class="how-grid">
        <div class="how-step"><div class="feature-icon">${icon('wallet',24)}</div><h3>Conecta tu billetera</h3><p>Vincula tu dirección pública para consultar saldos y preparar cobros con Stellar.</p></div>
        <div class="how-step"><div class="feature-icon">${icon('request',24)}</div><h3>Crea o prepara un pago</h3><p>Genera una solicitud o abre una operación para que tu billetera la autorice.</p></div>
        <div class="how-step"><div class="feature-icon">${icon('check',24)}</div><h3>Confirma en la red</h3><p>Verifica la transacción en Stellar y consulta sus datos comprobables.</p></div>
      </div>
    </div></section>
    <section class="section why-section"><div class="container"><div class="band"><div class="band-text"><span class="kicker">Transparencia desde el inicio</span><h2>Construida para una red abierta.</h2><p>AYNQORA conecta solicitudes, QR y movimientos con Stellar.</p></div><a class="btn btn-primary" href="${state.user?'#/app/overview':'#/explore/overview'}">${state.user?'Abrir panel':'Abrir AYNQORA'} ${icon('arrow',18)}</a></div></div></section>
  </main>${footer()}`;
}
function authPage(kind='login') {
  const signin = kind === 'login';
  const register = kind === 'register';
  const forgot = kind === 'forgot';
  const reset = kind === 'reset';
  const title = signin?'Bienvenido de nuevo':register?'Crea tu cuenta':forgot?'Recuperar contraseña':'Establecer nueva contraseña';
  const description = signin?'Accede a tus herramientas de cobro y pagos.':register?'Un espacio personal para gestionar tus operaciones en Stellar.':forgot?'Te enviaremos un enlace para restablecer tu contraseña.':'Introduce una contraseña nueva para proteger tu cuenta.';
  const disabled = !auth.available || state.authBusy;
  const action = signin?'Iniciar sesión':register?'Crear cuenta':forgot?'Enviar enlace':'Actualizar contraseña';
  return `<div class="auth-layout"><div class="auth-aside"><a class="logo-link" href="#/">${logo()}</a><span class="tag">${icon('shield',15)} Tu espacio AYNQORA</span><h2>El control de tus pagos, en un solo lugar.</h2><p>Solicitudes de cobro, billetera de consulta y movimientos de Stellar Testnet, accesibles con tu sesión.</p><div class="auth-aside-art"><div class="auth-art-icon">${icon('wallet',35)}</div><strong>Herramientas listas para ti</strong><span>Un panel enfocado en tus operaciones.</span></div></div>
    <div class="auth-card card"><span class="kicker">Acceso a la plataforma</span><h1>${title}</h1><p class="auth-description">${description}</p>
      ${!auth.available?`<div class="notice auth-alert" role="status">${icon('info',18)} <span>El servicio de cuentas no está disponible en este momento. <strong>El espacio público está disponible sin registrarte.</strong> <a class="text-link" href="#/explore/overview">Entrar a AYNQORA Testnet ${icon('arrow',14)}</a></span></div>`:''}
      ${state.authError?`<div class="notice error auth-alert" role="alert">${icon('info',18)} <span>${e(state.authError)}</span></div>`:''}
      ${state.authInfo?`<div class="notice auth-alert" role="status">${icon('check',18)} <span>${e(state.authInfo)}</span></div>`:''}
      <form id="${signin?'login-form':register?'register-form':forgot?'forgot-form':'reset-form'}" class="auth-form">
        ${!reset?`<div class="field"><label for="auth-email">Correo electrónico</label><input id="auth-email" type="email" name="email" placeholder="nombre@correo.com" autocomplete="email" required maxlength="254" ${disabled?'disabled':''} /></div>`:''}
        ${!forgot?`<div class="field"><label for="auth-password">${reset?'Contraseña nueva':'Contraseña'}</label><input id="auth-password" name="password" type="password" placeholder="Mínimo 8 caracteres" minlength="8" autocomplete="${signin?'current-password':'new-password'}" required maxlength="128" ${disabled?'disabled':''}/></div>`:''}
        ${register||reset?`<div class="field"><label for="auth-confirm">Confirmar contraseña</label><input id="auth-confirm" name="confirm" type="password" minlength="8" maxlength="128" autocomplete="new-password" required ${disabled?'disabled':''}/></div>`:''}
        ${signin?`<div class="auth-extras"><a href="#/forgot">¿Olvidaste tu contraseña?</a></div>`:''}
        <button type="submit" class="btn btn-primary full" ${disabled?'disabled':''}>${state.authBusy?'<span class="loader"></span>':icon('arrow',18)} ${state.authBusy?'Procesando...':action}</button>
      </form>
      ${signin||register?`<div class="oauth-divider"><span>o continúa con</span></div><button type="button" class="btn btn-google full" data-action="google-login" ${disabled?'disabled':''}><svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true"><path fill="#4285F4" d="M22.56 12.25c0-.82-.07-1.42-.23-2.05H12v3.9h6.07c-.12.97-.78 2.45-2.23 3.43v2.8h3.58c2.08-1.91 3.14-4.73 3.14-8.08z"/><path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.67l-3.58-2.8c-.98.66-2.23 1.06-3.7 1.06-2.86 0-5.29-1.93-6.16-4.53H2.16v2.84A11 11 0 0 0 12 23z"/><path fill="#FBBC05" d="M5.84 14.06A6.6 6.6 0 0 1 5.5 12c0-.72.13-1.42.34-2.06V7.1H2.16A11 11 0 0 0 1 12c0 1.78.42 3.46 1.16 4.9z"/><path fill="#EA4335" d="M12 5.41c1.62 0 3.06.56 4.21 1.64l3.15-3.15A10.98 10.98 0 0 0 12 1a11 11 0 0 0-9.84 6.1l3.68 2.84c.87-2.6 3.3-4.53 6.16-4.53z"/></svg> Continuar con Google</button>`:''}
      <div class="auth-switch"><a class="btn btn-outline full" href="#/explore/overview">${icon('wallet',17)} Explorar sin iniciar sesión</a></div>
      <div class="auth-switch">${signin?`¿Todavía no tienes cuenta? <a href="#/register">Regístrate</a>`:register?`¿Ya tienes cuenta? <a href="#/login">Inicia sesión</a>`:`<a href="#/login">Volver a iniciar sesión</a>`}</div>
      <p class="auth-note"><a class="text-link" href="#/terms">Términos y condiciones</a></p>
    </div>
  </div>`;
}
function authLoading() {return `<div class="auth-loading" role="status"><span class="loader"></span><h2>Comprobando tu sesión</h2><p>Validamos tu acceso antes de abrir las herramientas.</p></div>`;}
function pageHeader(kicker,title,description,right='') {
  return `<div class="page-header"><div><span class="eyebrow">${kicker}</span><h1>${title}</h1><p>${description}</p></div>${right}</div>`;
}
function empty(message,title='Todavia no hay datos') {
  return `<div class="empty">${icon('wallet',27)}<strong>${title}</strong><p>${message}</p></div>`;
}
function txRows(limit=6) {
  if (!state.snapshot?.payments?.length) return empty('Cuando conectes una direcci&oacute;n activa, aqu&iacute; aparecer&aacute;n pagos reales obtenidos de Stellar Testnet.','Sin movimientos disponibles');
  return `<div class="rowlist">${state.snapshot.payments.slice(0,limit).map(p => {
    const isIn=p.direction==='received';
    return `<a class="transaction-row" href="${explorerTx(p.hash)}" target="_blank" rel="noopener noreferrer" title="Ver transaccion en Stellar Expert"><span class="transaction-icon ${isIn?'':'sent'}">${icon(isIn?'arrow':'send',19)}</span><span class="transaction-info"><strong>${isIn?'Pago recibido':'Pago enviado'}</strong><span>${e(shorten(p.other))} &middot; ${e(formatDate(p.timestamp))}</span></span><span class="transaction-amount"><strong class="${isIn?'positive':''}">${isIn?'+':'-'}${e(formatAmount(p.amount))} ${e(p.asset)}</strong><span>Ver en Explorer ${icon('external',11)}</span></span></a>`;
  }).join('')}</div>`;
}
function profilePage(){
  if(!state.user||state.demo)return pageHeader('Cuenta','Mi perfil','Inicia sesión para gestionar tu perfil.');
  const name=state.profileNameDraft??state.publicName;
  return `${pageHeader('Cuenta','Mi perfil','Gestiona tus datos personales y la visibilidad de tu identidad.')}
  <div class="personal-profile-layout">
    <section class="card panel personal-profile-card">
      <div class="personal-profile-heading"><div class="user-avatar personal-profile-preview">${avatarMarkup()}</div><div><h2 translate="no">${e(state.publicName||'AYNQORA')}</h2><p class="tiny">Tu identidad en AYNQORA</p></div></div>
      <form id="profile-name-form">
        <div class="field"><label for="profile-public-name">Nombre público</label><input id="profile-public-name" name="publicName" maxlength="60" value="${e(name)}" placeholder="Escribe el nombre que quieres mostrar" autocomplete="off" ${!state.avatarSharingLoaded||state.profileLoading||state.profileNameBusy?'disabled':''}/><small>Al guardarlo, los usuarios con sesión iniciada que encuentren tu tarjeta podrán ver este nombre. Déjalo vacío para ocultarlo.</small></div>
        <button type="submit" class="btn btn-primary btn-small" ${!state.avatarSharingLoaded||state.profileLoading||state.profileNameBusy?'disabled':''}>${state.profileNameBusy?'Guardando...':'Guardar cambios'}</button>
      </form>
      ${state.profileLoading?'<p class="tiny" role="status">Consultando...</p>':''}
      ${state.profileError?`<p class="tiny" role="alert">${e(state.profileError)}</p><button type="button" class="btn btn-outline btn-small" data-action="refresh-profile" ${state.profileLoading||state.profileNameBusy||state.avatarSharingBusy||state.avatarBusy?'disabled':''}>Actualizar datos</button>`:''}
    </section>
    <section class="card panel personal-profile-card"><h2>Datos de la cuenta</h2><p class="tiny">Tu correo electrónico no se muestra a los destinatarios de pagos.</p><div class="personal-profile-field"><span>Correo electrónico</span><strong translate="no">${e(state.user.email||'—')}</strong></div><div class="personal-profile-field"><span>AYNQORA ID</span>${state.virtualCard?`<strong translate="no">${e(formatVirtualCardId(state.virtualCard.public_id))}</strong>`:'<a class="text-link" href="#/app/card">Tarjeta virtual</a>'}</div></section>
    <section class="personal-profile-photo">${avatarControls()}</section>
  </div>`;
}
function overview() {
  const balances = state.snapshot?.balances || [];
  const first=balances.find(b=>b.code==='XLM') || balances[0];
  const shown=first ? `${formatAmount(first.amount)} ${first.code}`:'--';
  const count=state.snapshot?.payments?.length || 0;
  return `${pageHeader('Tu espacio financiero','Resumen','Consulta tus saldos, cobros y movimientos en Stellar Testnet.',`<button class="btn btn-outline btn-small" data-action="refresh" ${state.isLoading||!state.account?'disabled':''}>${state.isLoading?'<span class="loader"></span>':icon('refresh',17)} Actualizar</button>`)}
  
  ${state.error ? `<div class="notice error status-banner">${icon('info')} ${e(state.error)}</div>`:''}
  <section class="account-hero">
    <div class="balance-hero"><p>${state.account?'Saldo de prueba · Testnet':'Sin billetera vinculada'}</p><h2>${e(state.isLoading?'Consultando...':shown)}</h2><p style="margin-top:8px;position:relative;z-index:1">${state.account ? `Cuenta: ${e(shorten(state.account,9,7))}`:'Vincula una direcci&oacute;n p&uacute;blica para ver tus datos.'}</p><div class="hero-bottom"><a href="#/app/wallet" class="btn btn-primary btn-small">${icon('wallet',16)} ${state.account?'Administrar billetera':'Vincular billetera'}</a>${state.account?`<button class="btn btn-outline btn-small" data-action="copy" data-copy="${e(state.account)}">${icon('copy',14)} Copiar</button>`:''}</div></div>
    <div class="actions-stack"><a href="#/app/receive" class="action-tile teal"><div class="action-copy"><span class="square">${icon('request',27)}</span><div><h3>Cobrar</h3><p>Crear solicitud de pago</p></div></div>${icon('arrow',21)}</a><a href="#/app/scan" class="action-tile"><div class="action-copy"><span class="square">${icon('send',25)}</span><div><h3>Pagar con QR</h3><p>Escanear o abrir un pago</p></div></div>${icon('arrow',20)}</a><a href="#/app/card" class="action-tile"><div class="action-copy"><span class="square">${icon('card',25)}</span><div><h3>Tarjeta virtual</h3><p>Tu identificador único para recibir pagos</p></div></div>${icon('arrow',20)}</a></div>
  </section>
  <div class="summary-grid">
    <article class="card metric"><span class="metric-icon">${icon('wallet',24)}</span><div><p>Activos en cuenta</p><strong>${state.snapshot ? balances.length : '--'}</strong></div></article>
    <article class="card metric"><span class="metric-icon">${icon('activity',24)}</span><div><p>Pagos recientes</p><strong>${state.snapshot ? count : '--'}</strong></div></article>
    <article class="card metric"><span class="metric-icon">${icon('request',24)}</span><div><p>Solicitudes guardadas</p><strong>${state.account?state.requests.filter(r=>r.address===state.account).length:'--'}</strong></div></article>
  </div>
  <div class="dashboard-bottom">
    <article class="card panel"><div class="card-head"><h3>Movimientos recientes</h3><a class="text-link" href="#/app/transactions">Ver todos ${icon('arrow',15)}</a></div>${txRows(5)}</article>
    <article class="card panel stellar-card"><div class="card-head"><h3>Mis solicitudes</h3><a class="text-link" href="#/app/requests">Ver todas ${icon('arrow',15)}</a></div>
      ${state.requests.filter(r=>r.address===state.account).length ? `<div class="request-preview-list">${state.requests.filter(r=>r.address===state.account).slice(0,3).map(r=>`<button type="button" class="request-preview" data-action="details" data-id="${e(r.id)}"><span><strong>${e(formatAmount(r.amount))} ${e(r.assetCode)}</strong><small ${r.concept?'translate="no"':''}>${e(r.concept||'Solicitud de cobro')}</small></span><span class="tag ${r.status==='paid'?'confirmed':'pending'}">${r.status==='paid'?'Verificado':'Pendiente'}</span></button>`).join('')}</div>`:empty('Aquí aparecerán tus solicitudes de cobro de esta cuenta.','Sin solicitudes guardadas')}
    </article>
  </div>`;
}
function assetOptions() {
  const choices=[{code:'XLM',issuer:''}];
  const used=new Set();
  return choices.filter(b=>{const k=b.code+':'+b.issuer;if(used.has(k))return false;used.add(k);return true;}).map(b=>`<option value="${e(`${b.code}:${b.issuer}`)}">${e(b.code)}${b.issuer?` (${e(shorten(b.issuer,5,4))})`:''}</option>`).join('');
}
function requests() {
  const list=state.requests.filter(r=>r.address===state.account);
  return `${pageHeader('Cobros','Solicitudes de pago','Genera una solicitud SEP-7, comp&aacute;rtela y verifica su recepci&oacute;n en Stellar.')}
  
  <div class="dashboard-bottom" style="grid-template-columns:minmax(0,1fr) minmax(0,.9fr);align-items:start">
    <div class="card form-panel"><div class="card-head"><h3>Nueva solicitud</h3><span class="tag">SEP-7</span></div>
      ${!state.account?`<div class="notice warning" style="margin-bottom:22px">${icon('info')} Primero <a class="text-link" href="#/app/wallet">vincula tu direcci&oacute;n p&uacute;blica</a> para indicar d&oacute;nde recibir los pagos.</div>`:''}
      <form id="create-form">
        <div class="field"><label for="receive-address">Direcci&oacute;n de destino</label><input id="receive-address" name="address" value="${e(state.account)}" readonly placeholder="Vincula una direccion primero" required /></div>
        <div class="form-grid"><div class="field"><label for="request-amount">Monto</label><input id="request-amount" name="amount" inputmode="decimal" placeholder="Ej. 25.50" required maxlength="20" /></div><div class="field"><label for="request-asset">Activo</label><select id="request-asset" name="asset">${assetOptions()}</select></div></div>
        <div class="field"><label for="request-concept">Concepto</label><input id="request-concept" name="concept" maxlength="90" placeholder="Ej. Pago de pedido" /><small>La referencia de conciliaci&oacute;n se generar&aacute; autom&aacute;ticamente.</small></div>
        <button class="btn btn-primary full" type="submit" ${!state.account?'disabled':''}>${icon('plus',18)} Crear solicitud de cobro</button>
      </form>
    </div>
    <div class="card panel"><div class="card-head"><h3>Mis solicitudes</h3><span class="tag gray">${list.length} registradas</span></div>
      ${list.length?`<div class="request-list">${list.slice(0,15).map(r=>`<article class="request-item" style="border:1px solid var(--line);border-radius:16px"><div><span class="tag ${r.status==='paid'?'confirmed':'pending'}">${r.status==='paid'?'Pago verificado':'Pendiente'}</span><h3>${e(formatAmount(r.amount))} ${e(r.assetCode)}</h3><p><span ${r.concept?'translate="no"':''}>${e(r.concept||'Solicitud de pago')}</span><br>${e(formatDate(r.createdAt))}</p></div><div class="request-actions"><button class="btn btn-outline btn-small" data-action="details" data-id="${e(r.id)}">${icon('external',14)} Ver</button><button class="btn btn-soft btn-small" data-action="verify" data-id="${e(r.id)}" ${state.isVerifying===r.id?'disabled':''}>${state.isVerifying===r.id?'<span class="loader"></span>':icon('refresh',14)} Verificar</button></div></article>`).join('')}</div>`:empty(state.demo?'Crea una solicitud; se guardará en este navegador.':'Crea una solicitud y quedará guardada de forma privada en tu cuenta.','Sin solicitudes todav\u00eda')}
    </div>
  </div>`;
}
function sendPage() {
  const pending=getPendingTransfer();
  return `${pageHeader('Transferencias','Enviar un pago','Elige el destinatario, revisa la operación y autorízala en tu billetera Varial conectada.')}
  
  <div class="card form-panel narrow"><div class="card-head"><h3>Datos de la transferencia</h3><span class="tag gold">Stellar Testnet</span></div>
    <p class="tiny" style="margin-bottom:18px">Billetera remitente: ${state.account?e(shorten(state.account,14,12)):'no vinculada'}. Solo se permiten cuentas de destino activas en Testnet.</p>
    <div class="field ayn-card-lookup"><label for="send-card-id">Número de tarjeta AYNQORA (opcional)</label><div class="ayn-card-lookup-row"><input id="send-card-id" value="${e(state.sendCardId)}" placeholder="AYN-..." maxlength="24" autocomplete="off" spellcheck="false" /><button type="button" class="btn btn-outline" data-action="resolve-send-card" ${state.recipientLookupBusy||state.sending?'disabled':''}>${state.recipientLookupBusy?'Consultando...':'Buscar destinatario'}</button></div></div>
    ${recipientMarkup(state.recipientCard,state.sendDestination.trim().toUpperCase())}
    <form id="send-form">
      <div class="field"><label for="send-dest">Destinatario (G...)</label><input id="send-dest" name="destination" value="${e(state.sendDestination||'')}" placeholder="G..." maxlength="56" required autocomplete="off" /></div>
      <div class="form-grid"><div class="field"><label for="send-amount">Monto en XLM de Testnet</label><input id="send-amount" name="amount" value="${e(state.sendAmount||'')}" inputmode="decimal" placeholder="1.00" required /></div><div class="field"><label for="send-memo">Memo opcional</label><input id="send-memo" name="memo" value="${e(state.sendMemo||'')}" maxlength="28" /></div></div>
      <button class="btn btn-primary" type="submit" ${!state.account||state.sending||pending?'disabled':''}>${icon('check',18)} Revisar transferencia</button>
    </form>
    ${state.sendUri&&!pending?`<div class="transfer-review" role="region" aria-label="Revisión de la transferencia">
      <span class="tag gray">Revisión de la transferencia</span><h3>${e(formatAmount(state.sendAmount))} XLM (Testnet)</h3>
      <p>Desde: <strong>${e(shorten(state.account,14,12))}</strong></p>
      <p>Hacia: <strong>${e(shorten(state.sendDestination,14,12))}</strong></p>
      ${recipientMarkup(state.recipientCard,state.sendDestination)}
      <p>Memo: <strong ${state.sendMemo?'translate="no"':''}>${e(state.sendMemo||'Ninguno')}</strong></p>
      <p>Comisión: determinada por Stellar; consulta el detalle final en la billetera.</p>
      <div class="form-buttons"><button type="button" class="btn btn-primary" data-action="sign-transfer" ${state.sending?'disabled':''}>${state.sending?'<span class="loader"></span>':icon('shield',17)} Firmar y enviar con Varial</button>
      <a class="btn btn-outline" href="${e(state.sendUri)}">Abrir SEP-7</a></div>
    </div>`:''}
    ${state.sendError?`<div class="notice" role="alert"><strong>${e(state.sendError)}</strong></div>`:''}
    ${pending?`<div class="notice transfer-confirm" role="status"><strong>Resultado del envío pendiente de verificar.</strong><p class="tiny">No repitas el pago hasta comprobar su estado en Stellar.</p><p><a href="${explorerTx(pending.hash)}" target="_blank" rel="noopener noreferrer">Ver en Explorer</a></p><button type="button" class="btn btn-outline btn-small" data-action="check-transfer" ${state.sending?'disabled':''}>Verificar estado del envío</button></div>`:''}
    ${state.sendConfirmed?`<div class="notice confirmed transfer-confirm"><strong>Transacción confirmada en Stellar Testnet.</strong><a href="${explorerTx(state.sendConfirmed.hash)}" target="_blank" rel="noopener noreferrer">Ver comprobante: ${e(shorten(state.sendConfirmed.hash,12,12))} ${icon('external',15)}</a></div>`:''}
  </div>`;
}
let smartEpoch=0;
const smartInitial=()=>({direction:'pay',mode:'sandbox',amount:'',merchant:null,quote:null,error:'',busy:false,sample:false});
function resetSmartQr(){smartEpoch++;state.smart=smartInitial();}
function smartInvalidate(){smartEpoch++;state.smart.quote=null;state.smart.error='';state.smart.busy=false;}
async function loadSmartQuote(){
 const smart=state.smart,amount=normalizeBob(smart.amount);
 if(!amount){smartInvalidate();smart.error=QR_ERRORS.amount;render();return;}
 if(smart.merchant&&(smart.merchant.currency!=='BOB'||smart.merchant.hasSurcharge))return;
 await stopCamera();
 if(state.smart!==smart||state.route!=='scan')return;
 smartInvalidate();const epoch=smartEpoch;
 smart.amount=amount;smart.busy=true;render();
 try{
  const quote=await requestSmartQuote({amount,direction:smart.direction,mode:smart.mode});
  if(smartEpoch===epoch&&state.route==='scan'&&state.smart===smart)smart.quote=quote;
 }catch(err){if(smartEpoch===epoch&&state.smart===smart)smart.error=errorMessage(err,QUOTE_ERROR);}
 finally{if(smartEpoch===epoch&&state.smart===smart){smart.busy=false;if(state.route==='scan')render();}}
}
function smartPanel(){
 const s=state.smart,m=s.merchant,q=s.quote,locked=m?.amount!==null&&m?.amount!==undefined;
 const unavailable=m&&(m.currency!=='BOB'||m.hasSurcharge);
 return `<section class="card panel smart-panel" id="smart-panel" aria-label="Smart QR">
  <div class="card-head"><div><span class="kicker">Smart QR</span><h2>Conversión BOB / XLM</h2></div><span class="tag gray">Sin liquidación real</span></div>
  <div class="smart-switch" role="group" aria-label="Dirección de conversión">
    <button type="button" class="btn ${s.direction==='pay'?'btn-primary':'btn-outline'}" data-action="smart-direction" data-direction="pay" aria-pressed="${s.direction==='pay'}">Pagar QR con XLM</button>
    <button type="button" class="btn ${s.direction==='buy'?'btn-primary':'btn-outline'}" data-action="smart-direction" data-direction="buy" aria-pressed="${s.direction==='buy'}">Comprar XLM con BOB</button>
  </div>
  ${m?`<div class="smart-merchant"><div><span class="tiny">Datos del QR (no verificados)</span><h3 translate="no">${e(m.merchant)}</h3><small translate="no">${e(m.city)} · ${e(m.country)} · ${e(m.currency)}</small></div><button type="button" class="btn btn-outline btn-small" data-action="smart-clear">Quitar QR</button></div>`:''}
  ${unavailable?`<p class="tiny" role="alert">${m.hasSurcharge?'Este QR contiene recargos que todavía no se pueden calcular.':QR_ERRORS.currency}</p>`:`
  <form id="smart-quote-form">
    <div class="form-grid">
      <div class="field"><label for="smart-bob-amount">Importe en bolivianos</label><input id="smart-bob-amount" name="amount" inputmode="decimal" maxlength="12" placeholder="50.00" value="${e(s.amount)}" ${locked?'readonly':''} ${s.busy?'disabled':''} required/></div>
      <div class="field"><label for="smart-mode">Tipo de cotización</label><select id="smart-mode" name="mode"><option value="sandbox" ${s.mode==='sandbox'?'selected':''}>Prueba (tasa ficticia)</option><option value="reference" ${s.mode==='reference'?'selected':''}>Referencia de mercado</option></select></div>
    </div>
    <button type="submit" class="btn btn-primary" ${s.busy?'disabled':''}>${s.busy?'Consultando...':'Calcular conversión'}</button>
  </form>`}
  ${s.error?`<p class="tiny" role="alert">${e(s.error)}</p>`:''}
  ${q?`<div class="smart-quote" id="smart-quote-result" role="status">
    <span class="tag ${q.mode==='sandbox'?'gray':'confirmed'}">${q.mode==='sandbox'?'Cotización simulada':'Referencia de mercado (Coinbase)'}</span>
    <div class="smart-values"><div><small>${s.direction==='pay'?(m?'Importe del QR':'Importe en bolivianos'):'Importe de compra'}</small><strong>${e(formatAmount(q.bobAmount,2,2))} BOB</strong></div>${icon('arrow',20)}<div><small>${s.direction==='pay'?'XLM necesarios (estimación)':'XLM a recibir (estimación)'}</small><strong>${e(formatUnits(BigInt(q.xlmAmount.replace('.','')),localeTag(state.locale)))} XLM</strong></div></div>
    <p class="tiny">1 XLM = <span translate="no">${e(formatAmount(q.bobPerXlm,2,8))} BOB</span></p>
    <p class="tiny"><span>Consulta válida hasta</span> <span translate="no">${e(new Intl.DateTimeFormat(localeTag(state.locale),{hour:'2-digit',minute:'2-digit',second:'2-digit'}).format(new Date(q.expiresAt)))}</span></p>
    <p class="tiny">Sin comisiones de proveedor ni liquidación bancaria. No es una oferta ejecutable.</p>
    <button type="button" class="btn btn-outline btn-small" data-action="smart-requote">Actualizar cotización</button>
  </div>`:''}
  <div class="smart-demo"><button type="button" class="btn btn-outline btn-small" data-action="smart-example">Probar QR de ejemplo</button>${s.sample?'<div class="qr" id="smart-sample-qr"></div><p class="tiny">QR de ejemplo sin cuenta bancaria asociada.</p>':''}</div>
 </section>`;
}
function drawSmartExample(){
 const el=document.querySelector('#smart-sample-qr');
 if(!el||!state.smart.sample||typeof window.QRCode!=='function')return;
 try{el.replaceChildren();new window.QRCode(el,{text:sampleMerchantQr(),width:180,height:180,colorDark:'#102d43',colorLight:'#ffffff',correctLevel:window.QRCode.CorrectLevel?.M});}catch{}
}

function scanPage() {
  return `${pageHeader('Pagos','Pagar con QR','Escanea códigos Stellar o QR de pago compatibles y calcula su conversión.')}
  
  <div class="qr-pay-layout">
    <section class="card panel qr-scan-panel">
      <div class="qr-scan-icon">${icon('scan',31)}</div>
      <span class="kicker">Escaneo rápido</span><h2>Apunta la cámara al código</h2>
      
      <div class="qr-scan-controls">
        <button type="button" class="btn btn-primary" data-action="start-camera" ${state.scanning||state.smart.busy?'disabled':''}>${icon('scan',18)} ${state.scanning?'Escaneando...':'Activar cámara'}</button>
        <button type="button" class="btn btn-outline" data-action="stop-camera" ${!state.scanning?'disabled':''}>Detener</button>
      </div>
      <video id="qr-video" autoplay muted playsinline style="display:${state.scanning?'block':'none'};width:100%;max-width:470px;border-radius:16px;margin-top:15px"></video>
      <p class="tiny">Compatible con tarjetas AYNQORA, Stellar SEP-7 y QR de comercio EMV con moneda identificable.</p>
    </section>
    <section class="card panel qr-input-panel">
      <span class="kicker">Otras formas de pagar</span><h2>Importar o pegar</h2>
      <form id="qr-import-form" class="qr-import-simple">
        <div class="field">
          <label for="qr-file">Seleccionar una imagen QR</label>
          <input type="file" name="image" id="qr-file" accept="image/png,image/jpeg,image/webp"/>
          <small>Al seleccionarla se procesa automáticamente.</small>
        </div>
        <div class="field">
          <label for="qr-text">Contenido del código QR</label>
          <textarea name="uri" id="qr-text" rows="2" placeholder="AYN-..., SEP-7 o QR de pago" maxlength="2048" autocomplete="off"></textarea>
        </div>
        <button class="btn btn-outline" type="submit">${icon('search',17)} Buscar destinatario</button>
      </form>
      
    </section>
  </div>${smartPanel()}`;
}
function transactions() {
  return `${pageHeader('Actividad','Movimientos','Transacciones consultadas directamente desde Stellar Testnet.',`<button class="btn btn-outline btn-small" data-action="refresh" ${state.isLoading||!state.account?'disabled':''}>${icon('refresh',16)} Actualizar</button>`)}
    ${state.error?`<div class="notice error status-banner">${icon('info')} ${e(state.error)}</div>`:''}
    <article class="card panel"><div class="card-head"><h3>Pagos registrados en la red</h3><span class="tag gray">${state.snapshot?.payments?.length??0} movimientos consultados</span></div>${txRows(25)}</article>
    <p class="tiny" style="margin-top:15px">Se muestran hasta 25 operaciones de tipo pago asociadas a la cuenta. La consulta no incluye todas las operaciones de contratos, trades o ajustes de red.</p>`;
}

function fundingPanel() {
  return `<section class="card panel funding-panel" aria-label="Fondos de Stellar Testnet">
    <div class="card-head"><div><span class="kicker">Stellar Testnet</span><h3>Añadir fondos de prueba</h3></div><span class="tag">XLM de Testnet</span></div>
    <p class="tiny funding-intro">Activa una nueva cuenta mediante Friendbot.</p>
    ${!state.account ? `<div class="notice">${icon('info',18)} Primero vincula una dirección pública Stellar en Billetera.</div>`
      : state.demo ? `<div class="notice">${icon('info',18)} Para solicitar fondos, inicia sesión y vincula esta dirección a tu cuenta.</div><a class="btn btn-outline funding-signin" href="#/login">Iniciar sesión</a>`
      : `<div class="funding-actions">
          ${state.snapshot ? `<span class="tag confirmed">${icon('check',15)} Cuenta activa</span>`
             : `<button class="btn btn-primary" type="button" data-action="fund-testnet" ${state.fundingBusy || state.isLoading ? 'disabled' : ''}>${state.fundingBusy ? '<span class="loader"></span>' : icon('wallet',18)} ${state.fundingBusy ? 'Activando cuenta...' : 'Solicitar XLM gratis'}</button>`}
          <button class="btn btn-outline" type="button" data-action="refresh" ${state.fundingBusy || state.isLoading ? 'disabled' : ''}>${icon('refresh',16)} Actualizar saldo</button>
        </div>`}
    ${state.fundingMessage ? `<p class="funding-feedback" role="status">${icon('check',17)} ${e(state.fundingMessage)}</p>` : ''}
    ${state.fundingError ? `<p class="funding-feedback funding-error" role="alert">${icon('info',17)} ${e(state.fundingError)}</p>` : ''}
  </section>`;
}


function receivePage() {
  const card=state.demo?null:state.virtualCard;
  const destination=card?.wallet_address||state.account;
  const loading=!state.demo&&state.cardLoading;
  const qr=loading?null:receiveQrPayload({cardId:card?.public_id||'',address:state.account,origin:location.origin});
  return `${pageHeader('Cobros','Recibir con QR','Comparte tu QR permanente o crea un cobro con un monto y una referencia verificable.')}
    
    <div class="qr-flow-layout">
      <section class="card panel qr-primary">
        <div class="qr-flow-top"><div><span class="kicker">Tu QR de recepción</span><h2>Listo para compartir</h2></div><span class="tag">Stellar Testnet</span></div>
        ${loading?'<div class="notice"><span class="loader"></span> Preparando tu QR...</div>':qr?`
          <div class="qr-display"><div id="receive-qr" class="qr-canvas" role="img" aria-label="Código QR de recepción"></div></div>
          <div class="qr-flow-identity"><span>${qr.kind==='card'?'Tu AYNQORA ID':'Tu dirección Stellar'}</span><code>${e(qr.label)}</code></div>
          <div class="qr-flow-actions">
            <button type="button" class="btn btn-primary" data-action="share-qr" data-payload="${e(qr.payload)}">${icon('send',17)} Compartir</button>
            <button type="button" class="btn btn-outline" data-action="download-qr" data-qr-target="receive-qr" data-qr-name="receive">${icon('external',16)} Descargar QR</button>
            <button type="button" class="btn btn-soft" data-action="copy" data-copy="${e(qr.payload)}">${icon('copy',16)} Copiar enlace</button>
          </div>
          <p class="tiny qr-help">Este QR permanece disponible. La persona que lo abra podrá introducir el monto y revisar el destinatario antes de pagar.</p>
        `:`
          <div class="qr-empty"><div class="qr-empty-icon">${icon('scan',33)}</div><strong>Tu QR aparecerá aquí</strong><p>Vincula una billetera para generar automáticamente tu QR de recepción.</p><a class="btn btn-primary" href="${workspaceUrl('wallet')}">${icon('wallet',17)} Vincular billetera</a></div>
        `}
      </section>
      <section class="card panel qr-create-panel">
        <span class="kicker">Cobro con importe</span><h2>Crear QR de cobro</h2>
        <p class="tiny">Indica un importe y crearemos una solicitud SEP-7 con una referencia única para comprobar el pago.</p>
        <form id="quick-receive-form" class="qr-quick-form">
          <div class="field"><label for="quick-receive-amount">Monto en XLM de Testnet</label><input id="quick-receive-amount" name="amount" type="text" inputmode="decimal" maxlength="20" placeholder="Ej. 12.50" autocomplete="off" required ${!destination||state.requestBusy?'disabled':''}/></div>
          <div class="field"><label for="quick-receive-concept">Concepto (opcional)</label><input id="quick-receive-concept" name="concept" type="text" maxlength="90" placeholder="Ej. Compra" autocomplete="off" ${!destination||state.requestBusy?'disabled':''}/></div>
          <button class="btn btn-primary" type="submit" ${!destination||state.requestBusy?'disabled':''}>${state.requestBusy?'<span class="loader"></span>':icon('request',18)} ${state.requestBusy?'Creando solicitud...':'Generar QR de cobro'}</button>
        </form>
        <div class="qr-create-footer"><a class="text-link" href="${workspaceUrl('requests')}">Ver mis solicitudes ${icon('arrow',16)}</a></div>
      </section>
    </div>`;
}
function publicWalletPaymentPage() {
  const address=String(location.hash||'').slice('#/pay-wallet/'.length).split('?')[0];
  const valid=isPublicKey(address);
  return `${pageHeader('Pagar con AYNQORA','Pago por QR','Revisa la cuenta receptora y prepara una transferencia con tu billetera Stellar.')}
    <div class="card panel ayn-pay-panel">
      <span class="tag">Stellar Testnet</span>
      <h2>Enviar XLM</h2>
      ${!valid?`<div class="notice error" role="alert">${icon('info',18)} La dirección del QR no es válida.</div>`
      :`
        <div class="ayn-card-linked"><span>Dirección Stellar que recibirá el pago</span><code>${e(address)}</code></div>
        <form id="wallet-payment-form"><div class="field"><label for="wallet-pay-amount">Monto en XLM de Testnet</label><input id="wallet-pay-amount" name="amount" type="text" inputmode="decimal" maxlength="20" placeholder="Ej. 5.00" required autocomplete="off" /></div>
          <button class="btn btn-primary" type="submit">${icon('send',18)} Revisar transferencia</button>
        </form>
        
      `}
    </div>`;
}
function drawReceiveQr() {
  if(state.route!=='receive')return;
  const element=document.querySelector('#receive-qr');
  if(!element)return;
  const qr=receiveQrPayload({cardId:state.demo?'':state.virtualCard?.public_id||'',address:state.account,origin:location.origin});
  if(!qr)return;
  if(typeof window.QRCode!=='function') {element.textContent='QR temporalmente no disponible. Usa Copiar enlace.';return;}
  try {
    element.replaceChildren();
    new window.QRCode(element,{text:qr.payload,width:220,height:220,colorDark:'#102d43',colorLight:'#ffffff',correctLevel:window.QRCode.CorrectLevel?.M});
  }catch {element.textContent='QR temporalmente no disponible. Usa Copiar enlace.';}
}


function cardThemePicker() {
  const current=normalizeCardTheme(state.cardTheme);
  const saved=Boolean(state.virtualCard);
  return `<section class="card panel ayn-theme-section" aria-label="Selector de diseños de tarjeta virtual">
    <div class="ayn-theme-top"><div><span class="kicker">Personaliza tu tarjeta</span><h3>Elige tu diseño</h3><p class="tiny">Seis estilos, una misma identidad. Cambiar la apariencia no modifica tu número AYNQORA, tu dirección Stellar ni tu QR.</p></div><span class="tag">${state.cardThemeBusy?'Guardando...':saved?'Diseño vinculado a tu cuenta':'Vista previa'}</span></div>
    <div class="ayn-theme-gallery" role="group" aria-label="Diseños disponibles">
      ${CARD_THEMES.map(theme=>`<button type="button" class="ayn-theme-option ${theme.id===current?'selected':''}" data-action="choose-card-theme" data-theme="${theme.id}" aria-pressed="${theme.id===current}" aria-label="${e(i18n(theme.name,state.locale))}. ${e(i18n(theme.description,state.locale))}" ${state.cardThemeBusy||state.cardLoading?'disabled':''}>
        <span class="ayn-card-visual ayn-card-thumbnail theme-${theme.id}" aria-hidden="true">
          <span class="ayn-theme-thumb-top"><span class="ayn-theme-thumb-brand"><img src="./assets/aynqora-original-mark.png" width="22" height="22" alt="" /> AYNQORA</span><span class="ayn-theme-thumb-network">TESTNET</span></span>
          <span class="ayn-theme-thumb-curve" aria-hidden="true"></span>
          <span class="ayn-theme-thumb-bottom">TARJETA VIRTUAL <span>AYNQORA ID</span></span>
        </span>
        <span class="ayn-theme-info"><strong>${e(theme.name)}</strong><span>${e(theme.description)}</span></span>
        <span class="ayn-theme-check" aria-hidden="true">${icon('check',15)}</span>
      </button>`).join('')}
    </div>
    <p class="tiny ayn-theme-note">${state.demo?'Explora los diseños. Inicia sesión para guardar tu elección.':saved?'Tu diseño elegido se guarda en Supabase y se mostrará al volver a entrar.':'El diseño seleccionado se guardará al obtener tu tarjeta virtual.'}</p>
  </section>`;
}
function virtualCardPage() {
  const card=state.virtualCard;
  const shareUrl=card?virtualCardPayUrl(card.public_id,location.origin):'';
  return `${pageHeader('AYNQORA ID','Tarjeta virtual','Tu identidad pública para recibir pagos sin compartir una dirección Stellar extensa.')}
    
    <section class="ayn-card-grid">
      <div class="card panel ayn-card-panel">
        <span class="eyebrow">UNA TARJETA POR USUARIO</span>
        <h2>${card?'Tu tarjeta está lista':'Una identidad. Una sola tarjeta.'}</h2>
        <p class="tiny">Comparte tu AYNQORA ID o su código QR para recibir pagos.</p>
        ${state.demo?`<div class="notice">${icon('info',18)} Inicia sesión para obtener una tarjeta virtual permanente.</div><a class="btn btn-primary" href="#/login">Iniciar sesión</a>`
          :state.cardLoading?`<div class="notice"><span class="loader"></span> Consultando la tarjeta de tu cuenta...</div>`
          :card?`
              <div class="ayn-card-actions"><a class="btn btn-primary" href="${workspaceUrl('receive')}">${icon('request',17)} Recibir pago</a><button class="btn btn-outline" data-action="copy" data-copy="${e(card.public_id)}">${icon('copy',17)} Copiar ID</button><button class="btn btn-outline" data-action="share-qr" data-payload="${e(shareUrl)}">${icon('send',17)} Compartir</button><button class="btn btn-outline" data-action="download-qr" data-qr-target="ayn-virtual-card-qr" data-qr-name="card">${icon('external',17)} Descargar QR</button></div>
              <div class="ayn-card-linked"><span>Destino de los pagos</span><code>${e(card.wallet_address)}</code></div>
              `
          :!state.account?`<div class="notice warning">${icon('info',18)} Antes de emitirla debes vincular tu dirección pública Stellar Testnet.</div><a href="#/app/wallet" class="btn btn-primary">Vincular billetera</a>`
          :`
             <div class="ayn-card-linked"><span>Dirección que quedará asociada</span><code>${e(state.account)}</code></div>
             <button class="btn btn-primary ayn-issue-button" type="button" data-action="issue-virtual-card" ${state.cardIssueBusy?'disabled':''}>${state.cardIssueBusy?'<span class="loader"></span>':icon('card',19)} ${state.cardIssueBusy?'Emitiendo tarjeta...':'OBTENER TARJETA VIRTUAL'}</button>`}
        ${state.cardError?`<div class="notice error" role="alert">${icon('info',18)} ${e(state.cardError)}</div>`:''}
      </div>
      <div class="ayn-card-display">
        <div class="ayn-card-visual theme-${normalizeCardTheme(state.cardTheme)} ${card?'issued':'not-issued'}">
          <div class="ayn-card-visual-head"><span class="ayn-card-wordmark"><img class="ayn-card-brand-mark" src="./assets/aynqora-original-mark.png" width="42" height="40" alt="" /> AYNQORA</span><span class="ayn-card-network">TESTNET</span></div>
          <div class="ayn-card-visual-mid"><span>IDENTIFICADOR DE PAGO</span><strong>${card?e(formatVirtualCardId(card.public_id)):'AYN  ••••  ••••  ••••  ••••  ••••'}</strong></div>
          <div class="ayn-card-visual-bottom"><div><span>TITULAR</span><strong translate="no">${e(state.user?.email?state.user.email.split('@')[0].slice(0,22):'AYNQORA')}</strong></div><div><span>RED</span><strong>Stellar Testnet</strong></div></div>
          <div class="ayn-card-visual-decoration" aria-hidden="true"></div>
        </div>
        ${card?`<div class="card panel ayn-qr-panel"><div class="ayn-qr-frame" id="ayn-virtual-card-qr" aria-label="Código QR de la tarjeta virtual"></div><div><strong>Comparte tu tarjeta</strong><p class="tiny">Este QR abre el pago por AYNQORA ID.</p><a class="text-link" href="${e(shareUrl)}">Ver enlace de cobro ${icon('arrow',16)}</a></div></div>`:`<p class="tiny ayn-card-hint">La tarjeta aparecerá aquí después de emitirla y seguirá disponible al iniciar sesión de nuevo.</p>`}
      </div>
    </section>
    <div class="ayn-card-display">
      <div class="ayn-card-actions"><button class="btn btn-outline" type="button" id="ayn-card-theme-trigger" data-action="toggle-card-themes" aria-expanded="${state.cardThemePickerOpen}" aria-controls="ayn-card-theme-picker">DECIDE TU DISEÑO ${icon(state.cardThemePickerOpen?'close':'chevron',17)}</button></div>
      <div id="ayn-card-theme-picker" ${state.cardThemePickerOpen?'':'hidden'}>${state.cardThemePickerOpen?cardThemePicker():''}</div>
    </div>`;
}
function publicCardPaymentPage() {
  const id=String(location.hash||'').slice(6).split('?')[0].toUpperCase();
  const card=state.cardResolveId===id?state.resolvedCard:null;
  return `${pageHeader('Pagar con AYNQORA','Tarjeta virtual','Introduce un monto y autoriza el pago desde tu billetera Stellar Testnet.')}
    <div class="card panel ayn-pay-panel">
      <span class="tag">Stellar Testnet</span><h2>${e(formatVirtualCardId(id)||'Identificador AYNQORA')}</h2>
      ${state.cardResolveBusy?'<div class="notice"><span class="loader"></span> Consultando el destinatario...</div>':''}
      ${state.cardResolveError?`<div class="notice error" role="alert">${icon('info',18)} ${e(state.cardResolveError)}</div>`:''}
      ${card?`${recipientMarkup(card,card.wallet_address)}<div class="ayn-card-linked"><span>Dirección Stellar que recibirá el pago</span><code>${e(card.wallet_address)}</code></div>
        <form id="card-payment-form"><div class="field"><label for="card-pay-amount">Monto en XLM de Testnet</label><input type="text" id="card-pay-amount" name="amount" value="${e(state.cardPayAmount)}" required inputmode="decimal" placeholder="Ej. 5.00" autocomplete="off" /></div>
        <button type="submit" class="btn btn-primary">${icon('send',18)} Preparar transferencia</button></form>
        `:''}
    </div>`;
}
function drawVirtualCardQr() {
  if(!state.virtualCard||state.route!=='card')return;
  const element=document.querySelector('#ayn-virtual-card-qr');
  if(!element)return;
  if(typeof window.QRCode!=='function'){element.textContent='QR no disponible; utiliza el enlace de pago.';return;}
  try {
    element.replaceChildren();
    new window.QRCode(element,{text:virtualCardPayUrl(state.virtualCard.public_id,location.origin),width:172,height:172,colorDark:'#102d43',colorLight:'#ffffff',correctLevel:window.QRCode.CorrectLevel?.M});
  }catch{element.textContent='QR no disponible; utiliza el enlace de pago.';}
}
function walletPage() {
  const balances=state.snapshot?.balances||[];
  return `${pageHeader('Billetera','Tu cuenta en Stellar','Vincula una dirección pública para consultar saldos y movimientos.')}
    
    <div class="dashboard-bottom" style="grid-template-columns:minmax(0,1.03fr) minmax(0,.97fr);align-items:start">
      <div class="card form-panel"><div class="card-head"><h3>Direcci&oacute;n de consulta</h3><span class="tag gold">Solo lectura</span></div>
        <form id="address-form"><div class="field"><label for="wallet-address">Clave p&uacute;blica Stellar (G...)</label><input id="wallet-address" name="address" value="${e(state.account)}" maxlength="56" spellcheck="false" autocomplete="off" placeholder="Ej. G..." required /><small>Solo direcciones públicas G... </small></div><div class="form-buttons"><button class="btn btn-primary" type="submit">${icon('wallet',17)} Consultar billetera</button><button class="btn btn-outline" type="button" data-action="wallet-connect">Conectar extensi&oacute;n</button></div></form>
        ${state.account?`<div style="margin-top:22px;display:grid;gap:11px"><div class="address-box">${e(state.account)}</div><div class="form-buttons" style="margin-top:0"><button class="btn btn-soft btn-small" data-action="copy" data-copy="${e(state.account)}">${icon('copy',15)} Copiar direcci&oacute;n</button><a class="btn btn-outline btn-small" href="${explorerAccount(state.account)}" target="_blank" rel="noopener noreferrer">${icon('external',15)} Ver en Explorer</a><button class="btn btn-ghost btn-small" data-action="forget">Desvincular</button></div></div>`:''}
        ${state.error?`<div class="notice error" style="margin-top:20px">${icon('info',17)} ${e(state.error)}</div>`:''}
      </div>
      <div class="card panel"><div class="card-head"><h3>Activos disponibles</h3><span class="tag">Testnet</span></div>
        ${balances.length?`<div class="asset-grid">${balances.map(b=>`<div class="asset"><span>${e(b.code)}${b.issuer?' &middot; activo emitido':''}</span><strong>${e(formatAmount(b.amount,2,7))}</strong>${b.issuer?`<span title="${e(b.issuer)}">Emisor: ${e(shorten(b.issuer,5,5))}</span>`:'<span>Activo nativo de Stellar</span>'}</div>`).join('')}</div>`:empty('Vincula una cuenta activa para mostrar saldos consultados en vivo.','Sin balances consultados')}
      </div>
    </div>
    ${fundingPanel()}
    <section class="mainnet-section card panel">
      <div class="card-head"><div><span class="kicker">Stellar Mainnet</span><h3>Consultar cuenta de la red pública</h3></div><span class="tag gold">Solo lectura</span></div>
      
      <form id="mainnet-lookup-form" class="mainnet-lookup"><label class="sr-only" for="mainnet-address">Dirección pública Mainnet</label><input id="mainnet-address" name="address" value="${e(state.publicLookup)}" maxlength="56" spellcheck="false" autocomplete="off" placeholder="Dirección Stellar G..." required /><button class="btn btn-outline" type="submit" ${state.publicLoading?'disabled':''}>${state.publicLoading?'<span class="loader"></span>':icon('search',16)} Consultar Mainnet</button></form>
      ${state.publicError?`<p class="mainnet-error" role="alert">${e(state.publicError)}</p>`:''}
      ${state.publicSnapshot?`<div class="mainnet-result"><div class="address-box">${e(state.publicSnapshot.address)}</div><div class="asset-grid">${state.publicSnapshot.balances.map(b=>`<div class="asset"><span>${e(b.code)}</span><strong>${e(formatAmount(b.amount))}</strong></div>`).join('')}</div><a class="text-link" href="https://stellar.expert/explorer/public/account/${e(state.publicSnapshot.address)}" target="_blank" rel="noopener noreferrer">Ver cuenta en Stellar Expert ${icon('external',14)}</a></div>`:''}
    </section>`;
}
const businessLabels={all:'Todos',paid:'Pago verificado',pending:'Pendiente',expired:'Vencido',other:'Otro estado'};
const periodLabels={all:'Todo el historial',today:'Hoy',week:'Últimos 7 días',month:'Este mes'};
function businessContext(){return {store:activeStore(),user:activeUserId(),demo:state.demo};}
function sameBusinessContext(ctx){return ctx.store===activeStore()&&ctx.user===activeUserId()&&ctx.demo===state.demo&&canUseTools();}
const requestList=()=>state.route==='business'?state.businessRequests:state.requests;
const categoryLabels={retail:'Tienda y comercio',food:'Alimentos y bebidas',services:'Servicios profesionales',online:'Comercio en línea',other:'Otro'};
const businessProfileDefaults=()=>({name:state.business?.business_name||'',description:state.business?.description||'',category:state.business?.category||'',walletAddress:state.business?.wallet_address||''});
function businessProfileForm(setup){
  const draft=state.businessProfileDraft||businessProfileDefaults();
  return `<form id="business-form" class="business-profile-editor"><div id="business-profile-editor" class="form-grid">
    <div class="field"><label for="business-name">Nombre del negocio</label><input id="business-name" name="name" value="${e(draft.name)}" minlength="2" maxlength="90" required placeholder="Nombre comercial"/></div>
    <div class="field"><label for="business-category">Tipo de negocio</label><select id="business-category" name="category" required><option value="" ${draft.category?'':'selected'}>Selecciona una categoría</option>${BUSINESS_CATEGORIES.map(key=>`<option value="${key}" ${draft.category===key?'selected':''}>${categoryLabels[key]}</option>`).join('')}</select></div>
    <div class="field business-setup-wide"><label for="business-description">Descripción (opcional)</label><textarea id="business-description" name="description" maxlength="500" rows="3" placeholder="Productos o servicios">${e(draft.description)}</textarea></div>
    <div class="field business-setup-wide"><label for="business-wallet">Dirección Stellar del negocio</label><input id="business-wallet" name="walletAddress" value="${e(draft.walletAddress)}" maxlength="56" autocomplete="off" spellcheck="false" placeholder="G..." required ${setup?'':'readonly'}/><small>${setup?'Usa una dirección pública G... de Testnet distinta de tu billetera personal.':'Esta dirección se mantiene fija para conservar la identidad de los cobros.'}</small>${setup?`<button type="button" class="btn btn-outline btn-small" data-action="business-connect-wallet" ${state.businessBusy?'disabled':''}>${icon('wallet',16)} Conectar billetera del negocio</button>`:''}</div>
  </div><button class="btn btn-primary" type="submit" ${state.businessBusy?'disabled':''}>${state.businessBusy?'Guardando...':setup?'Activar mi negocio':'Guardar comercio'}</button></form>`;
}
function businessSetup(){
  return `${pageHeader('AYNQORA BUSINESS','Mi comercio','Un espacio independiente de tu cuenta personal.')} 
  <section class="card business-onboarding"><div class="business-mark">${icon('store',32)}</div><h2>Bienvenido a AYNQORA Business</h2><p>Organiza tus cobros, ventas y comprobantes en un perfil exclusivamente comercial.</p>
  ${state.businessLoadError?`<div class="notice error" role="alert">${e(state.businessLoadError)}</div><button type="button" class="btn btn-outline" data-action="business-refresh" ${state.businessRefreshBusy?'disabled':''}>Actualizar datos</button>`:!state.businessLoaded||state.dataLoading?`<p class="tiny"><span class="loader"></span> Consultando...</p>`:state.businessProfileOpen?businessProfileForm(true):`<button type="button" class="btn btn-primary" data-action="business-profile">${icon('store',18)} CONFIGURA TU NEGOCIO</button>`}
  <a class="text-link" href="${workspaceUrl('overview')}">Volver a personal</a></section>`;
}

function businessPage(){
  if(!state.businessLoaded||!isBusinessConfigured(state.business))return businessSetup();
  const name=state.business?.business_name||'';
  const now=Date.now(),locale=localeTag(state.locale);
  const periodRows=businessRows(state.businessRequests,{period:state.businessPeriod,now});
  const rows=businessRows(state.businessRequests,{period:state.businessPeriod,status:state.businessStatus,query:state.businessQuery,now});
  const metrics=businessMetrics(periodRows,now),days=businessWeek(state.businessRequests,now);
  const max=days.reduce((m,d)=>d.total>m?d.total:m,0n);
  const address=state.business.wallet_address,ready=isPublicKey(address)&&!state.dataLoading;
  const money=value=>formatUnits(value,locale);
  const number=value=>new Intl.NumberFormat(locale).format(value);
  const metric=(label,value,detail,extra='')=>'<article class="card business-metric '+extra+'"><span>'+label+'</span><strong>'+value+'</strong><small>'+detail+'</small></article>';
  return `${pageHeader('AYNQORA BUSINESS','Mi comercio','Cobra, verifica tus ventas y consulta tus resultados desde un solo lugar.',`<button type="button" class="btn btn-outline btn-small" data-action="business-refresh" ${state.businessRefreshBusy||state.isVerifying||state.requestBusy||state.dataLoading||state.businessBusy?'disabled':''}>${icon('refresh',16)} Actualizar datos</button>`)}
    
    ${state.error?`<div class="notice error" role="alert">${e(state.error)}</div>`:''}
    <section class="card business-hero">
      <div class="business-identity"><div class="business-mark">${icon('store',25)}</div><div><span class="kicker">Tu espacio comercial</span><h2 translate="no">${e(name||'AYNQORA Business')}</h2><p class="tiny" ${state.business?.description?'translate="no"':''}>${state.business?.description?e(state.business.description):name?'Perfil comercial guardado':'Personaliza tu comercio para empezar.'}</p></div></div>
      <button type="button" class="btn btn-outline btn-small" data-action="business-profile" aria-expanded="${state.businessProfileOpen}" aria-controls="business-profile-editor" ${state.dataLoading||state.businessBusy?'disabled':''}>${state.businessProfileOpen?'Cerrar perfil':'Editar perfil'}</button>
      ${state.businessProfileOpen?businessProfileForm(false):''}
    </section>
    <div class="business-toolbar"><div><h3>Resumen de ventas</h3><p class="tiny">Solo solicitudes conciliadas. Los filtros de búsqueda y estado se aplican al historial.</p></div><div class="field business-period"><label for="business-period">Período</label><select id="business-period">${BUSINESS_PERIODS.map(key=>`<option value="${key}" ${state.businessPeriod===key?'selected':''}>${periodLabels[key]}</option>`).join('')}</select></div></div>
    <div class="business-metrics">
      ${metric('Ingresos confirmados',state.dataLoading?'—':money(metrics.total)+' XLM','Cobros de prueba en Stellar','business-metric-primary')}
      ${metric('Ventas confirmadas',state.dataLoading?'—':number(metrics.paid),'Solicitudes con comprobante')}
      ${metric('Cobros pendientes',state.dataLoading?'—':number(metrics.pending),'Por verificar')}
      ${metric('Ticket promedio',state.dataLoading?'—':money(metrics.average)+' XLM','Promedio de cobros XLM')}
    </div>
    <div class="business-workspace">
      <section class="card panel business-cashier">
        <span class="kicker">Terminal de cobro</span><h2>Nuevo cobro</h2><p class="tiny">Introduce el importe y muestra el QR a tu cliente.</p>
        ${ready?`<div class="business-wallet"><span class="tag confirmed">Stellar Testnet</span><code>${e(shorten(address,9,8))}</code><button type="button" class="btn btn-soft btn-small" data-action="copy" data-copy="${e(address)}">Copiar dirección</button></div>`:`<div class="notice">${state.dataLoading?'Consultando...':'Vincula una cuenta Stellar antes de generar un cobro.'} </div>`}
        <form id="business-charge-form">
          <div class="field"><label for="business-amount">Monto en XLM de Testnet</label><div class="business-amount"><input id="business-amount" name="amount" value="${e(state.businessDraft.amount)}" inputmode="decimal" placeholder="0.00" maxlength="20" required autocomplete="off" ${!ready||state.requestBusy?'disabled':''}/><span>XLM</span></div></div>
          <div class="field"><label for="business-concept">Concepto (opcional)</label><input id="business-concept" name="concept" value="${e(state.businessDraft.concept)}" placeholder="Ej. Pago de pedido" maxlength="90" autocomplete="off" ${!ready||state.requestBusy?'disabled':''}/></div>
          <button type="submit" class="btn btn-primary full" ${!ready||state.requestBusy||state.businessRefreshBusy||state.isVerifying?'disabled':''}>${icon('request',18)} ${state.requestBusy?'Creando solicitud...':'Generar QR de cobro'}</button>
        </form>
      </section>
      <section class="card panel business-chart"><div class="card-head"><div><span class="kicker">Actividad reciente</span><h3>Ingresos de los últimos 7 días</h3></div><span class="tag gray">XLM</span></div>
        <div class="business-bars" role="group" aria-label="Ingresos de los últimos 7 días">${days.map(d=>{const label=new Intl.DateTimeFormat(locale,{weekday:'short',day:'numeric'}).format(d.date);const pct=max?Number(d.total*100n/max):0;return `<div class="business-bar-day" title="${e(label+': '+money(d.total)+' XLM')}"><span class="business-bar-value">${e(money(d.total))}</span><div class="business-bar-track"><div class="business-bar-fill" style="height:${pct}%"></div></div><span>${e(label)}</span></div>`;}).join('')}</div>
        <p class="tiny">${max?'Importes de solicitudes verificadas según su fecha de confirmación.':'Los ingresos aparecerán después de verificar un cobro.'}</p>
      </section>
    </div>
    <section class="card panel business-history"><div class="card-head"><div><h3>Historial de cobros</h3><p class="tiny">${state.demo?'Registros locales de este navegador.':'Hasta 200 solicitudes comerciales recientes.'}</p></div><button type="button" class="btn btn-outline btn-small" data-action="business-export" ${!rows.length||state.dataLoading?'disabled':''}>${icon('external',16)} Exportar CSV</button></div>
      <form id="business-filter-form" class="business-filters"><div class="field"><label for="business-search">Buscar cobros</label><input id="business-search" name="query" value="${e(state.businessSearchDraft)}" maxlength="100" placeholder="Concepto, referencia o importe"/></div><div class="field"><label for="business-status">Estado</label><select id="business-status">${BUSINESS_STATUSES.map(key=>`<option value="${key}" ${state.businessStatus===key?'selected':''}>${businessLabels[key]}</option>`).join('')}</select></div><button class="btn btn-outline btn-small" type="submit">${icon('search',16)} Buscar</button></form>
      ${state.dataLoading?`<div class="notice"><span class="loader"></span> Consultando...</div>`:rows.length?`<div class="business-table-wrap"><table class="business-table"><thead><tr><th>Concepto</th><th>Importe</th><th>Estado</th><th>Fecha</th><th>Acciones</th></tr></thead><tbody>${rows.map(r=>{const status=businessStatus(r,now);return `<tr><td><strong ${r.concept?'translate="no"':''}>${e(r.concept||'Cobro')}</strong><small translate="no">${e(r.memo||'—')}</small></td><td><strong>${e(formatAmount(r.amount))} ${e(r.assetCode)}</strong></td><td><span class="tag ${status==='paid'?'confirmed':status==='pending'?'gold':'gray'}">${businessLabels[status]}</span></td><td>${e(formatDate(status==='paid'?(r.confirmedAt||r.createdAt):r.createdAt))}</td><td><div class="business-row-actions"><button type="button" class="btn btn-outline btn-small" data-action="details" data-id="${e(r.id)}">Ver</button>${(status==='pending'||status==='expired')?`<button type="button" class="btn btn-soft btn-small" data-action="verify" data-id="${e(r.id)}" ${state.isVerifying||state.businessRefreshBusy||state.requestBusy?'disabled':''}>Verificar</button>`:''}${status==='paid'?`<a class="text-link" href="${explorerTx(r.hash)}" target="_blank" rel="noopener noreferrer">Comprobante</a>`:''}</div></td></tr>`;}).join('')}</tbody></table></div>`:empty('No hay cobros que coincidan con estos filtros.','Sin cobros para mostrar')}
    </section>`;
}
function exportBusinessCsv(){
  const rows=businessRows(state.businessRequests,{period:state.businessPeriod,status:state.businessStatus,query:state.businessQuery});
  if(!rows.length)return;
  const tr=s=>i18n(s,state.locale);
  const csv=businessCsv(rows,{headers:['Identificador','Concepto','Importe','Activo','Referencia','Estado','Fecha de creación','Fecha de confirmación','Hash de transacción'].map(tr),status:Object.fromEntries(Object.entries(businessLabels).map(([k,v])=>[k,tr(v)]))});
  const url=URL.createObjectURL(new Blob([csv],{type:'text/csv;charset=utf-8'}));
  const link=document.createElement('a');link.href=url;link.download='aynqora-cobros-'+new Date().toISOString().slice(0,10)+'.csv';link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
}
let businessWatchTimer=null,businessWatchToken=0;
function stopBusinessWatch(){businessWatchToken++;clearTimeout(businessWatchTimer);businessWatchTimer=null;state.businessAutoId='';}
function startBusinessWatch(id){
  stopBusinessWatch();state.businessAutoId=id;
  const token=businessWatchToken,ctx=businessContext(),deadline=Date.now()+120000;
  const eligible=()=>businessWatchToken===token&&state.route==='business'&&state.activeRequest===id&&sameBusinessContext(ctx)&&state.businessRequests.some(r=>r.id===id&&businessStatus(r)==='pending');
  const poll=async()=>{
    if(!eligible()||Date.now()>=deadline){if(businessWatchToken===token){stopBusinessWatch();if(state.route==='business')render();}return;}
    if(!state.isVerifying&&(!globalThis.document.hidden)){
      const request=state.businessRequests.find(r=>r.id===id);
      try{const proof=await lookupConfirmedPayment(request);if(eligible()&&proof?.hash&&!state.isVerifying){await checkRequest(id,proof.hash);}}catch{}
    }
    if(eligible()&&Date.now()<deadline)businessWatchTimer=setTimeout(poll,15000);
    else if(businessWatchToken===token){stopBusinessWatch();if(state.route==='business')render();}
  };
  businessWatchTimer=setTimeout(poll,15000);
}

function modal() {
  if (!state.activeRequest) return '';
  const r = requestList().find(x=>x.id===state.activeRequest);
  if (!r) return '';
  const commercial=state.route==='business',status=businessStatus(r),showQr=!commercial||status==='pending';
  const uri=makePaymentUri({address:r.address,amount:r.amount,memo:r.memo,assetCode:r.assetCode,assetIssuer:r.assetIssuer});
  return `<div class="modal-shade" data-action="close-modal"><section role="dialog" aria-modal="true" aria-label="Detalle de solicitud" class="modal" id="request-modal" tabindex="-1">
      <div class="modal-top"><div><span class="kicker">Solicitud de cobro</span><h2>${e(formatAmount(r.amount))} ${e(r.assetCode)}</h2></div><button class="icon-button" data-action="close-modal" aria-label="Cerrar detalle">${icon('close')}</button></div>
      ${showQr?`<div class="qr" id="request-qr" aria-label="Codigo QR de solicitud SEP-7"><p class="tiny" style="text-align:center">Preparando QR...</p></div>`:`<div class="notice ${status==='paid'?'confirmed':'warning'}" role="status">${icon(status==='paid'?'check':'info',20)} <strong>${status==='paid'?'Cobro confirmado.':'Este cobro ya no está disponible para pagar.'}</strong></div>`}
      <div class="details"><div><span>Concepto</span><strong ${r.concept?'translate="no"':''}>${e(r.concept||'Cobro')}</strong></div><div><span>Red</span><strong>Stellar Testnet</strong></div><div><span>Estado</span><strong>${commercial?businessLabels[status]:r.status==='paid'?'Verificado':'Pendiente de verificar'}</strong></div><div><span>Referencia</span><strong class="memo">${e(r.memo)}</strong></div></div>
      ${state.businessAutoId===r.id&&businessStatus(r)==='pending'?'<p class="tiny" role="status">Comprobación automática durante 2 minutos mientras mantengas abierto este QR.</p>':''}
      ${r.hash?`<a class="text-link" style="margin-top:13px" href="${explorerTx(r.hash)}" target="_blank" rel="noopener noreferrer">Ver transacci&oacute;n confirmada ${icon('external',15)}</a>`:''}
      ${showQr?`<div class="form-buttons"><button class="btn btn-primary" data-action="share-qr" data-payload="${e(uri)}">${icon('send',16)} Compartir QR</button><button class="btn btn-outline" data-action="download-qr" data-qr-target="request-qr" data-qr-name="charge">${icon('external',16)} Descargar QR</button><button class="btn btn-soft" data-action="copy" data-copy="${e(uri)}">${icon('copy',16)} Copiar enlace</button><button class="btn btn-outline" data-action="verify" data-id="${e(r.id)}">${icon('refresh',16)} Verificar</button></div>`:status==='expired'?`<button type="button" class="btn btn-outline" data-action="verify" data-id="${e(r.id)}" ${state.isVerifying?'disabled':''}>${icon('refresh',16)} Verificar</button>`:'' }
      ${showQr?`<p class="tiny" style="margin-top:15px">${state.demo?'QR SEP-7 para Stellar Testnet. El estado verificado se conserva únicamente en este navegador.':'QR SEP-7 en Stellar Testnet. Comprueba la recepción con Verificar; el servidor valida la operación antes de confirmarla.'}</p>`:'' }
    </section></div>`;
}
function drawQr() {
  const r = requestList().find(x=>x.id===state.activeRequest);
  const element=document.querySelector('#request-qr');
  if (!r || !element) return;
  try {
    if (typeof window.QRCode !== 'function') {
      element.innerHTML='<p class="tiny" style="text-align:center">El generador QR no est&aacute; disponible sin conexi&oacute;n al proveedor. Puedes copiar el enlace SEP-7.</p>';
      return;
    }
    element.replaceChildren();
    new window.QRCode(element,{text:makePaymentUri({address:r.address,amount:r.amount,memo:r.memo,assetCode:r.assetCode,assetIssuer:r.assetIssuer}),width:205,height:205,colorDark:'#0b1f3e',colorLight:'#ffffff',correctLevel:window.QRCode.CorrectLevel?.M});
  } catch {
    element.innerHTML='<p class="tiny">El QR no pudo generarse. Copia el enlace SEP-7.</p>';
  }
}
function render() {
  state.route=route();
  if(state.route!=='card')state.cardThemePickerOpen=false;
  if(state.businessAutoId&&(state.route!=='business'||state.activeRequest!==state.businessAutoId||!state.businessRequests.some(r=>r.id===state.businessAutoId&&businessStatus(r)==='pending')))stopBusinessWatch();
  const views={landing,terms:termsPage,overview,receive:receivePage,requests,send:sendPage,scan:scanPage,transactions,wallet:walletPage,business:businessPage,card:virtualCardPage,profile:profilePage,'pay-card':publicCardPaymentPage,'pay-wallet':publicWalletPaymentPage,
    login:()=>authPage('login'),register:()=>authPage('register'),forgot:()=>authPage('forgot'),reset:()=>authPage('reset'),
    'auth-loading':authLoading};
  const currentPage=(views[state.route]||landing)();

  const page=state.demo?currentPage.replaceAll('#/app/','#/explore/'):currentPage;
  const isPublic=state.route==='landing';
  const isAuth=['login','register','forgot','reset','auth-loading'].includes(state.route);
  app.innerHTML=header()+drawer()+(isPublic?page:isAuth?`<main class="main auth-main"><div class="container">${page}</div></main>`:`<main class="main app-main"><div class="container">${page}</div></main>`)+(isPublic||isAuth?'':modal());
  document.body.classList.toggle('no-scroll',state.menu || !!state.activeRequest);
  if (state.activeRequest && !isAuth && !isPublic) {drawQr();document.querySelector('#request-modal')?.focus();}
  if (state.menu) document.querySelector('.drawer .nav-link')?.focus();
  drawVirtualCardQr();
  drawReceiveQr();
  if(state.route==='scan')drawSmartExample();
  applyLanguage(app,state.locale);
  if(toastMessage)toastNode.textContent=i18n(toastMessage,state.locale);
}
async function loadGuestData() {
  if(!state.demo)return;
  state.dataLoading=true;render();
  try {
    const [address,requests,business,businessRequests]=await Promise.all([guestStore.getWallet(),guestStore.getRequests(null,'personal'),guestStore.getBusiness(),guestStore.getRequests(null,'business')]);
    if(!state.demo)return;
    state.account=address;state.requests=requests;state.business=business;state.businessRequests=businessRequests;state.businessLoaded=true;state.businessLoadError='';state.snapshot=null;
    if(address)await refreshAccount(address);
  }catch(err){state.error=errorMessage(err,'No se pudo cargar el espacio público.');state.businessLoadError=state.error;}
  finally{state.dataLoading=false;render();}
}
async function synchronizeIdentity() {
  if (!auth.available) return;
  try {
    const user=await auth.getUser();
    const previousId=state.user?.id;
    assignUser(user);
    if (user && new URLSearchParams(globalThis.location?.search || '').has('auth')) {
      if (typeof globalThis.history?.replaceState === 'function') {
        globalThis.history.replaceState(null,'', `${location.pathname}#/app/overview`);
      } else location.hash='#/app/overview';
    }
    if (user && previousId !== user.id && state.account) void refreshAccount(state.account);
    render();
    if(user&&previousId!==user.id&&state.route==='pay-card'&&state.resolvedCard?.public_id===currentCardLink())selectRecipient(state.resolvedCard);
  } catch {
    assignUser(null);state.authStatus='anonymous';render();
  }
}
async function refreshAccount(address=state.account) {
  if (!isPublicKey(address)) return;
  state.isLoading=true;state.error='';render();
  try {
    const snapshot=await fetchAccountSnapshot(address);
    if (state.account===address) state.snapshot=snapshot;
  } catch (err) {if (state.account===address){state.snapshot=null;state.error=errorMessage(err,'No se pudo obtener la informaci\u00f3n.');}}
  finally {state.isLoading=false;render();}
}
async function copy(value) {
  try {await navigator.clipboard.writeText(value);notify('Copiado al portapapeles.');}
  catch {notify('No se pudo copiar. Selecciona el texto manualmente.');}
}


async function sharePaymentLink(payload) {
  if(!payload)throw new Error('No existe un enlace de pago para compartir.');
  const info={title:i18n('AYNQORA · Pago Stellar Testnet',state.locale),text:i18n('Recibir un pago de prueba mediante AYNQORA.',state.locale)};
  if(String(payload).startsWith('https://')||String(payload).startsWith('http://'))info.url=payload;
  else info.text=payload;
  if(typeof navigator.share==='function') {
    try{await navigator.share(info);return;}
    catch(err){if(err?.name==='AbortError')return;}
  }
  await copy(payload);
}
async function downloadPaymentQr(target,name) {
  if(!['receive-qr','ayn-virtual-card-qr','request-qr'].includes(target))throw new Error('No se encontró el código QR.');
  const element=document.querySelector('#'+target);
  const image=element?.querySelector('canvas')||element?.querySelector('img');
  if(!image)throw new Error('El QR todavía no está disponible.');
  if(image.tagName==='IMG'&&!image.complete&&image.decode)await image.decode();
  const canvas=document.createElement('canvas');
  canvas.width=320;canvas.height=320;
  const context=canvas.getContext('2d');
  if(!context)throw new Error('Tu navegador no admite la descarga del QR.');
  context.fillStyle='#ffffff';context.fillRect(0,0,320,320);
  context.drawImage(image,24,24,272,272);
  const link=document.createElement('a');
  link.href=canvas.toDataURL('image/png');
  link.download=safeQrFilename(name);
  link.click();
  notify('Código QR descargado.');
}

async function fundTestnetAccount() {
  if (state.fundingBusy || state.demo || !state.user || !isPublicKey(state.account)) return;
  const address=state.account;
  const userId=state.user.id;
  state.fundingBusy=true;state.fundingMessage='';state.fundingError='';render();
  try {
    if (!auth.client?.auth?.getSession) throw new Error('Tu sesión no está disponible. Vuelve a iniciar sesión.');
    const { data, error }=await auth.client.auth.getSession();
    if(error || !data?.session?.access_token) throw new Error('Tu sesión expiró. Vuelve a iniciar sesión.');
    const result=await requestTestnetFunding(address,data.session.access_token);
    if(state.account!==address || state.user?.id!==userId) return;
    if(result.status==='active') {
      state.fundingMessage='Esta cuenta ya está activa. Puedes recibir XLM desde otra billetera Testnet.';
      await refreshAccount(address);
    } else {
      const confirmed=await waitForTestnetAccount(address);
      if(state.account!==address || state.user?.id!==userId) return;
      if(confirmed) {
        state.fundingMessage='Cuenta activada. El saldo de XLM de prueba ya está disponible.';
        await refreshAccount(address);
      } else {
        state.fundingMessage='Friendbot recibió la solicitud. Pulsa Actualizar saldo en unos segundos para verificarla.';
      }
    }
  } catch(error) {
    if(state.account===address && state.user?.id===userId) {
      state.fundingError=errorMessage(error,'No se pudo activar la cuenta de Testnet.');
    }
  } finally {state.fundingBusy=false;render();}
}
async function connectWallet() {
  if(!canUseTools())return;
  try {
    const address=await connectTestnetWallet();
    await activeStore().saveWallet(activeUserId(),address);
    state.account=address;state.snapshot=null;state.fundingMessage='';state.fundingError='';
    notify(state.demo?'Billetera conectada en Testnet; dirección guardada en este navegador.':'Billetera conectada en Testnet; dirección guardada en tu cuenta.');
    await refreshAccount(address);
  } catch(err) {notify(errorMessage(err,'No se pudo conectar la billetera.'));}
}
async function checkRequest(id,hash='') {
  const r=requestList().find(x=>x.id===id);
  if(!r || state.isVerifying||!canUseTools()||state.businessRefreshBusy) return;
  const ctx=businessContext(),scope=state.route==='business'?'business':'personal';
  state.isVerifying=id;render();
  try {
    if (!hash) {
      const proof=await lookupConfirmedPayment(r);
      if (!proof?.hash) throw new Error('Aún no se ha detectado un pago confirmado con este monto y referencia.');
      hash=proof.hash;
    }
    if (!isTransactionHash(hash)) throw new Error('Hash de transacción inválido.');
    if(!sameBusinessContext(ctx))return;
    await ctx.store.verifyRequest(id,hash);
    const requests=await ctx.store.getRequests(ctx.user,scope);
    if(!sameBusinessContext(ctx))return;
    if(scope==='business')state.businessRequests=requests;else state.requests=requests;
    notify(state.demo?'Pago cotejado con Stellar Testnet; resultado guardado solo en este navegador.':'Pago confirmado por Horizon y registrado en Supabase.');
  } catch(err){ if(sameBusinessContext(ctx))notify(errorMessage(err,'No se pudo verificar el pago en el servidor.'));}
  finally{if(sameBusinessContext(ctx)){state.isVerifying='';render();}}
}
let videoStream=null, scanTimer=null;
async function stopCamera() {
  clearTimeout(scanTimer);scanTimer=null;
  videoStream?.getTracks().forEach(track=>track.stop());videoStream=null;
  state.scanning=false;
}
async function processQrContent(content) {
  const value=String(content||'').trim();
  const cardId=parseVirtualCardQr(value.startsWith('ayn-')?value.toUpperCase():value,location.origin);
  if(cardId) {
    await stopCamera();
    location.hash='#/pay/'+cardId;
    notify('Tarjeta AYNQORA detectada. Revisa el destinatario e introduce el importe.');
    return;
  }
  const walletAddress=parseWalletPaymentQr(value,location.origin);
  if(walletAddress){await stopCamera();location.hash='#/pay-wallet/'+walletAddress;notify('QR de billetera detectado. Comprueba el destinatario e introduce el importe.');return;}
  if(state.route==='scan'&&!/^web\+stellar:/i.test(value)){
    const mode=state.smart.mode;
    await stopCamera();if(state.route!=='scan')return;resetSmartQr();state.smart.mode=mode;
    try{
      const merchant=parseMerchantQr(value);
      if(!merchant){state.smart.error=QR_ERRORS.unsupported;render();document.querySelector('#smart-panel')?.scrollIntoView?.({block:'start'});return;}
      state.smart.merchant=merchant;state.smart.amount=merchant.currency==='BOB'?(merchant.amount||''):'';
      if(merchant.currency==='BOB'&&merchant.amount&&!merchant.hasSurcharge)await loadSmartQuote();else render();
      if(state.route==='scan')document.querySelector('#smart-panel')?.scrollIntoView?.({block:'start'});return;
    }catch(err){state.smart.error=errorMessage(err,QR_ERRORS.invalid);render();document.querySelector('#smart-panel')?.scrollIntoView?.({block:'start'});return;}
  }
  const p=parseTestnetPaymentUri(value);
  clearRecipient();state.sendCardId='';
  await stopCamera();state.sendDestination=p.destination;state.sendAmount=p.amount;
  state.sendMemo=p.memo;state.sendUri=makePaymentUri({address:p.destination,amount:p.amount,memo:p.memo});
  location.hash=workspaceUrl('send');notify('Solicitud leída. Revisa los datos y autoriza el pago cuando estés conforme.');
}
async function startCamera() {
  if(state.scanning||state.smart.busy)return;
  if(typeof BarcodeDetector==='undefined' && typeof globalThis.jsQR!=='function') throw new Error('El lector QR no está disponible. Pega el enlace SEP-7.');
  videoStream=await navigator.mediaDevices.getUserMedia({video:{facingMode:'environment'},audio:false});
  state.scanning=true;
  const startButton=document.querySelector('[data-action="start-camera"]');
  if(startButton){startButton.disabled=true;startButton.textContent=i18n('Escaneando...',state.locale);}
  const stopButton=document.querySelector('[data-action="stop-camera"]');
  if(stopButton)stopButton.disabled=false;
  const video=document.querySelector('#qr-video');
  if(video){video.srcObject=videoStream;video.style.display='block';await video.play();}
  const poll=async()=>{
    if(!state.scanning)return;
    try {
      const content=video?.readyState>=2 ? await readQrFromSource(video):null;
      if(content){await processQrContent(content);return;}
    }catch(err){notify(errorMessage(err,'No se pudo interpretar el código.'));await stopCamera();return;}
    scanTimer=setTimeout(poll,240);
  };
  scanTimer=setTimeout(poll,300);
}
document.addEventListener('input',event=>{
  const target=event.target;
  if(target?.id==='smart-bob-amount'){smartInvalidate();state.smart.amount=target.value;document.querySelector('#smart-quote-result')?.remove?.();}
  if(target?.id==='profile-public-name')state.profileNameDraft=target.value;
  if(target?.id==='card-pay-amount')state.cardPayAmount=target.value;
  if(target?.id==='send-card-id'){
    state.sendCardId=target.value;
    if(state.recipientLookupBusy||state.recipientCard?.public_id&&target.value.trim().toUpperCase()!==state.recipientCard.public_id){
      if(state.recipientCard&&state.sendDestination.trim().toUpperCase()===state.recipientCard.wallet_address){state.sendDestination='';const input=document.querySelector('#send-dest');if(input)input.value='';}
      clearVisibleRecipient();invalidateSendReview();
      const lookup=document.querySelector('[data-action="resolve-send-card"]');if(lookup){lookup.disabled=false;lookup.textContent=i18n('Buscar destinatario',state.locale);}
    }
  }
  if(target?.id==='send-dest'){
    if(state.recipientLookupBusy||state.recipientCard&&target.value.trim().toUpperCase()!==state.recipientCard.wallet_address){clearVisibleRecipient();state.sendCardId='';const input=document.querySelector('#send-card-id');if(input)input.value='';const lookup=document.querySelector('[data-action="resolve-send-card"]');if(lookup){lookup.disabled=false;lookup.textContent=i18n('Buscar destinatario',state.locale);}}
    state.sendDestination=target.value;invalidateSendReview();
  }
  if(target?.id==='send-amount'){state.sendAmount=target.value;invalidateSendReview();}
  if(target?.id==='send-memo'){state.sendMemo=target.value;invalidateSendReview();}
  if(target?.id==='business-amount')state.businessDraft.amount=target.value;
  if(target?.id==='business-concept')state.businessDraft.concept=target.value;
  if(target?.id==='business-search')state.businessSearchDraft=target.value;
  const field={'business-name':'name','business-description':'description','business-category':'category','business-wallet':'walletAddress'}[target?.id];
  if(field){state.businessProfileDraft??=businessProfileDefaults();state.businessProfileDraft[field]=target.value;}
});
document.addEventListener('change',event=>{
  if(event.target?.id==='smart-mode'&&['sandbox','reference'].includes(event.target.value)){smartInvalidate();state.smart.mode=event.target.value;if(normalizeBob(state.smart.amount))void loadSmartQuote();else render();return;}
  if(event.target?.id==='avatar-sharing'){void changeAvatarSharing(event.target.checked);return;}
  if(event.target?.id==='business-category'){state.businessProfileDraft??=businessProfileDefaults();state.businessProfileDraft.category=event.target.value;return;}
  if(event.target?.id==='business-period'&&BUSINESS_PERIODS.includes(event.target.value)){state.businessPeriod=event.target.value;render();document.querySelector('#business-period')?.focus();return;}
  if(event.target?.id==='business-status'&&BUSINESS_STATUSES.includes(event.target.value)){state.businessStatus=event.target.value;render();document.querySelector('#business-status')?.focus();return;}
  if(event.target?.id==='profile-photo-input'&&event.target.files?.[0]){void changeAvatar(event.target.files[0]);return;}
  if (event.target?.id==='language-select') {
    state.locale=setLanguage(event.target.value);render();
  }
  if(event.target?.id==='qr-file'&&event.target.files?.length)event.target.form?.requestSubmit();
});
document.addEventListener('click',async event => {
  const nav=event.target.closest('a[data-nav]');
  if (nav) {state.menu=false;render();return;}
  const button=event.target.closest('[data-action]');
  if (!button) return;
  const action=button.dataset.action;
  if(action?.startsWith('smart-')){
    if(state.route!=='scan'||!canUseTools())return;
    if(action==='smart-clear'){resetSmartQr();render();}
    else if(action==='smart-example'){await stopCamera();resetSmartQr();state.smart.sample=true;state.smart.merchant=parseMerchantQr(sampleMerchantQr());state.smart.amount=state.smart.merchant.amount;await loadSmartQuote();}
    else if(action==='smart-direction'&&['pay','buy'].includes(button.dataset.direction)){await stopCamera();const mode=state.smart.mode;resetSmartQr();state.smart.direction=button.dataset.direction;state.smart.mode=mode;render();}
    else if(action==='smart-requote'&&(!state.smart.merchant||(state.smart.merchant.currency==='BOB'&&!state.smart.merchant.hasSurcharge)))await loadSmartQuote();
    return;
  }
  if(action==='business-profile'&&state.route==='business'&&!state.dataLoading&&!state.businessBusy&&state.businessLoaded){state.businessProfileOpen=!state.businessProfileOpen;state.businessProfileDraft??=businessProfileDefaults();render();return;}
  if(action==='business-connect-wallet'&&state.route==='business'&&canUseTools()&&!state.businessBusy&&!isBusinessConfigured(state.business)){
    const ctx=businessContext();state.businessBusy=true;render();
    try{const address=await connectTestnetWallet();if(sameBusinessContext(ctx)){state.businessProfileDraft??=businessProfileDefaults();state.businessProfileDraft.walletAddress=address;}}
    catch(err){if(sameBusinessContext(ctx))notify(errorMessage(err,'No se pudo conectar la billetera.'));}
    finally{if(sameBusinessContext(ctx)){state.businessBusy=false;render();}}return;
  }
  if(action==='business-export'&&state.route==='business'&&canUseTools()){exportBusinessCsv();return;}
  if(action==='business-refresh'&&state.route==='business'&&canUseTools()){
    if(state.businessRefreshBusy||state.dataLoading||state.requestBusy||state.isVerifying||state.businessBusy)return;
    const ctx=businessContext();state.businessRefreshBusy=true;render();
    try{const [requests,business]=await Promise.all([ctx.store.getRequests(ctx.user,'business'),ctx.store.getBusiness(ctx.user)]);if(sameBusinessContext(ctx)){state.businessRequests=requests;state.business=business;state.businessLoaded=true;state.businessLoadError='';notify('Datos comerciales actualizados.');}}
    catch(err){if(sameBusinessContext(ctx)){state.businessLoadError=errorMessage(err,'No se pudo actualizar el comercio.');notify(state.businessLoadError);}}
    finally{if(sameBusinessContext(ctx)){state.businessRefreshBusy=false;render();}}
    return;
  }
  if (action==='google-login') {
    if (!auth.available || state.authBusy) return;
    state.authBusy=true;state.authError='';render();
    try { await auth.signInWithGoogle(); }
    catch (err) { state.authError = errorMessage(err,'No se pudo iniciar sesión con Google. Comprueba que el proveedor esté habilitado en Supabase.'); }
    finally {state.authBusy=false;render();}
    return;
  }
  if(action==='refresh-profile'){if(state.route==='profile'&&state.user&&!state.demo&&!state.profileLoading&&!state.profileNameBusy&&!state.avatarBusy&&!state.avatarSharingBusy)await loadAvatar(state.user);return;}
  if(action==='remove-avatar'){if(confirm(i18n('¿Eliminar tu foto de perfil?',state.locale)))await changeAvatar(null,true);return;}
  if (action==='signout') {
    if (!state.user || state.authBusy) return;
    state.authBusy=true;
    try { await auth.signOut(); assignUser(null); state.returnTo='overview'; location.hash='#/'; notify('Sesión cerrada.'); }
    catch(err) { notify(errorMessage(err,'No se pudo cerrar sesión.')); }
    finally { state.authBusy=false; state.menu=false; render(); }
    return;
  }
  if (action==='scroll-how') { document.querySelector('#como-funciona')?.scrollIntoView({behavior:'smooth'});return; }
  if (action==='close-modal' && event.target!==button && !event.target.closest('button')) return;
  if (['toggle-menu','close-menu','details','close-modal','forget'].includes(action)) {
    if (action==='toggle-menu') {lastFocused=document.activeElement;state.menu=!state.menu;}
    if (action==='close-menu') {state.menu=false;}
    if (action==='details') {lastFocused=document.activeElement;const item=requestList().find(r=>r.id===button.dataset.id);if(item){state.activeRequest=item.id;if(state.route==='business'&&businessStatus(item)==='pending')startBusinessWatch(item.id);}}
    if (action==='close-modal') {state.activeRequest=null;}
    if (action==='forget') {const old=state.account;try{if(canUseTools()&&old)await activeStore().removeWallet(activeUserId(),old);state.account='';state.snapshot=null;state.error='';notify('Dirección desvinculada.');}catch(err){notify(errorMessage(err,'No se pudo desvincular.'));}}
    render();
    if (!state.menu && !state.activeRequest) (lastFocused?.isConnected?lastFocused:document.querySelector('#menu-trigger'))?.focus();
    return;
  }
  if (action==='start-camera'){try{await startCamera();}catch(err){await stopCamera();render();notify(errorMessage(err,'Cámara no disponible.'));}return;}
  if (action==='stop-camera'){await stopCamera();render();return;}
  if (action==='scroll-features') {document.querySelector('#funciones')?.scrollIntoView({behavior:'smooth'});return;}
  if (action==='copy') {await copy(button.dataset.copy||'');return;}
  if (action==='share-qr') {try{await sharePaymentLink(button.dataset.payload||'');}catch(err){notify(errorMessage(err,'No se pudo compartir.'));}return;}
  if (action==='download-qr') {try{await downloadPaymentQr(button.dataset.qrTarget,button.dataset.qrName||'payment');}catch(err){notify(errorMessage(err,'No se pudo descargar el QR.'));}return;}
  if (action==='refresh') {await refreshAccount();return;}
  if (action==='wallet-connect') {await connectWallet();return;}
  if (action==='fund-testnet') {await fundTestnetAccount();return;}
  if (action==='issue-virtual-card') {await issueVirtualCard();return;}
  if (action==='toggle-card-themes' && state.route==='card') {
    state.cardThemePickerOpen=!state.cardThemePickerOpen;
    render();document.querySelector('#ayn-card-theme-trigger')?.focus();return;
  }
  if (action==='choose-card-theme') {if(state.route==='card'&&state.cardThemePickerOpen)await selectCardTheme(button.dataset.theme);return;}
  if (action==='resolve-send-card') {
    if(state.route!=='send'||!canUseTools()||state.sending||state.recipientLookupBusy)return;
    const id=String(document.querySelector('#send-card-id')?.value||'').trim().toUpperCase(),user=activeUserId(),demo=state.demo;
    clearRecipient();invalidateSendReview();state.sendCardId=id;state.sendDestination='';state.recipientLookupBusy=true;
    const epoch=recipientEpoch;render();
    const current=()=>epoch===recipientEpoch&&state.route==='send'&&activeUserId()===user&&state.demo===demo;
    try {
      const card=await cards.resolveCard(id);
      if(!current())return;
      if(!card)throw new Error('No existe una tarjeta con ese identificador.');
      state.sendDestination=card.wallet_address;selectRecipient(card);render();notify('Destinatario encontrado. Verifica la dirección y el monto antes de firmar.');
    }catch(err){if(current())notify(errorMessage(err,'No se pudo encontrar la tarjeta.'));}
    finally{if(current()){state.recipientLookupBusy=false;render();}}
    return;
  }
  if (action==='verify') {await checkRequest(button.dataset.id);return;}
  if (action==='check-transfer') {
    const source=state.account,pending=getPendingTransfer(source);
    if(!canUseTools()||state.sending||!pending)return;
    const userId=activeUserId();
    state.sending=true;state.sendError='';render();
    try{
      const result=await checkTestnetSubmission(pending);
      if(result.status!=='pending')setPendingTransfer(source,null);
      if(state.account!==source||activeUserId()!==userId)return;
      if(result.status==='confirmed'){state.sendConfirmed={...result,confirmed:true};state.sendUri='';notify('Transacción confirmada. Consulta el comprobante en Stellar Expert.');await refreshAccount(source);}
      else if(result.status==='failed'||result.status==='expired'){state.sendUri='';state.sendError=result.status==='failed'?'Stellar registró la transacción como fallida.':'El plazo de la transacción terminó sin confirmación en Stellar. Revisa tus movimientos antes de preparar otro pago.';}
      else notify('Resultado del envío pendiente de verificar.');
    }catch{if(state.account===source&&activeUserId()===userId)state.sendError='No se pudo consultar el estado del envío. No repitas el pago.';}
    finally{state.sending=false;render();}
    return;
  }
  if (action==='sign-transfer') {
    if(!canUseTools()||state.sending||!state.sendUri||!state.account||getPendingTransfer())return;
    const source=state.account,userId=activeUserId(),destination=state.sendDestination,amount=state.sendAmount,memo=state.sendMemo;
    if(!confirm(i18n('Enviar '+amount+' XLM de Testnet a '+destination+'? Debes confirmar la firma en Varial.',state.locale)))return;
    state.sending=true;state.sendError='';state.sendConfirmed=null;render();
    try {
      const result=await sendTestnetPayment({source,destination,amount,memo},{onSubmission:pending=>{
        if(state.account!==source||activeUserId()!==userId)throw new Error('Tu sesión no está disponible. Vuelve a iniciar sesión.');
        setPendingTransfer(source,pending);
      }});
      if(result.confirmed)setPendingTransfer(source,null);
      if(state.account!==source||activeUserId()!==userId)return;
      if(result.confirmed){state.sendConfirmed=result;state.sendUri='';notify('Transacción confirmada. Consulta el comprobante en Stellar Expert.');await refreshAccount(source);}
      else{state.sendUri='';notify('Resultado del envío pendiente de verificar.');}
    }catch(err){
      if(err?.submissionRejected)setPendingTransfer(source,null);
      if(state.account===source&&activeUserId()===userId){state.sendError=errorMessage(err,'No se pudo preparar el pago.');notify(state.sendError);}
    }finally{state.sending=false;render();}
    return;
  }
});
document.addEventListener('keydown',event => {
  if (event.key==='Escape') {if(state.activeRequest){state.activeRequest=null;render();}else if(state.menu){state.menu=false;render();document.querySelector('#menu-trigger')?.focus();}}
  if (event.key==='Tab' && (state.menu||state.activeRequest)) {
    const container=document.querySelector(state.activeRequest?'.modal':'.drawer');
    const focusables=[...container.querySelectorAll('a[href],button:not([disabled]),input:not([disabled]),select:not([disabled])')];
    if (!focusables.length) return;
    const first=focusables[0],last=focusables[focusables.length-1];
    if(event.shiftKey && document.activeElement===first){event.preventDefault();last.focus();}
    else if(!event.shiftKey && document.activeElement===last){event.preventDefault();first.focus();}
  }
});
document.addEventListener('submit',async event => {
  const form=event.target;
  const privateForms=['address-form','create-form','quick-receive-form','business-charge-form','business-filter-form','send-form','business-form','qr-import-form','smart-quote-form','mainnet-lookup-form','card-payment-form','wallet-payment-form','profile-name-form'];
  const authForms=['login-form','register-form','forgot-form','reset-form'];
  if (![...privateForms,...authForms].includes(form.id)) return;
  event.preventDefault();
  const data=new FormData(form);
  if (authForms.includes(form.id)) {
    if (!auth.available || state.authBusy) return;
    const email=String(data.get('email')||'').trim().toLowerCase();
    const password=String(data.get('password')||'');
    const confirm=String(data.get('confirm')||'');
    if (form.id!=='forgot-form' && password.length < 8) {state.authError='La contraseña debe tener al menos 8 caracteres.';render();return;}
    if (['register-form','reset-form'].includes(form.id) && password!==confirm) {state.authError='Las contraseñas no coinciden.';render();return;}
    state.authBusy=true;state.authError='';state.authInfo='';render();
    try {
      if (form.id==='login-form') {
        await auth.signIn(email,password);
        const user=await auth.getUser();
        if (!user) throw new Error('No se pudo verificar tu sesión. Intenta nuevamente.');
        assignUser(user);
        location.hash=`#/app/${state.returnTo||'overview'}`;
        notify('Sesión iniciada.');
        if (state.account) void refreshAccount(state.account);
      } else if (form.id==='register-form') {
        const result=await auth.signUp(email,password);
        if (result.session) {
          const user=await auth.getUser();
          if (user) {assignUser(user);location.hash='#/app/overview';notify('Cuenta creada.');}
        } else state.authInfo='Revisa tu correo para confirmar la cuenta. Después podrás iniciar sesión.';
      } else if (form.id==='forgot-form') {
        await auth.resetPassword(email);
        state.authInfo='Si existe una cuenta con ese correo, recibirás un enlace de recuperación.';
      } else {
        if (!state.recovering) throw new Error('Solicita un enlace de recuperación antes de actualizar la contraseña.');
        await auth.updatePassword(password);
        state.recovering=false;state.authInfo='Contraseña actualizada.';
        location.hash='#/app/overview';
      }
    } catch(err) {state.authError=errorMessage(err,'No se pudo completar la operación.');}
    finally {state.authBusy=false;render();}
    return;
  }
  if (!canUseTools() && !['card-payment-form','wallet-payment-form'].includes(form.id)) {state.returnTo='overview';location.hash='#/login';notify('Inicia sesión o utiliza el espacio público.');return;}
  if(form.id==='mainnet-lookup-form') {
    const addr=String(data.get('address')||'').trim().toUpperCase();
    state.publicLoading=true;state.publicLookup=addr;state.publicError='';state.publicSnapshot=null;render();
    try {state.publicSnapshot=await fetchMainnetAccountSnapshot(addr);}
    catch(err){state.publicError=errorMessage(err,'No se pudo consultar Mainnet.');}
    finally {state.publicLoading=false;render();}
    return;
  }
  if(form.id==='profile-name-form'){if(state.route==='profile'&&state.user&&!state.demo)await savePublicName(String(data.get('publicName')||''));return;}
  if(form.id==='wallet-payment-form') {
    const address=String(location.hash||'').slice('#/pay-wallet/'.length).split('?')[0];
    if(!isPublicKey(address)){notify('El QR no contiene una cuenta de destino válida.');return;}
    const amount=cleanAmount(data.get('amount'));
    if(!amount){notify('Introduce un importe mayor a cero.');return;}
    clearRecipient();state.sendCardId='';state.sendDestination=address;state.sendAmount=amount;state.sendMemo='';state.sendUri='';
    location.hash=state.user?'#/app/send':'#/explore/send';
    return;
  }
  if(form.id==='card-payment-form') {
    const card=state.resolvedCard;
    if(!card || card.public_id!==state.cardResolveId){notify('No se pudo verificar el destinatario.');return;}
    const amount=cleanAmount(data.get('amount'));
    if(!amount){notify('Indica un importe válido.');return;}
    state.sendDestination=card.wallet_address;state.sendCardId=card.public_id;state.sendAmount=amount;state.sendMemo='';state.sendUri='';
    if(state.recipientCard?.public_id!==card.public_id)selectRecipient(card);
    location.hash=state.user?'#/app/send':'#/explore/send';
    return;
  }
  if(form.id==='address-form') {
    const addr=String(data.get('address')||'').trim().toUpperCase();
    if(!isPublicKey(addr)) {notify('La direccion publica debe empezar con G y contener 56 caracteres.');return;}
    if(addr===state.business?.wallet_address){notify('La billetera del negocio debe ser distinta de la personal.');return;}
    try {await activeStore().saveWallet(activeUserId(),addr);state.account=addr;state.snapshot=null;state.fundingMessage='';state.fundingError='';await refreshAccount(addr);}
    catch(err){notify(errorMessage(err,'No se pudo guardar la dirección.'));}
    return;
  }
  if(form.id==='business-filter-form'){if(state.route==='business'&&canUseTools()){state.businessQuery=String(data.get('query')||'').slice(0,100);state.businessSearchDraft=state.businessQuery;render();}return;}
  if(form.id==='quick-receive-form'||form.id==='business-charge-form') {
    const commercial=form.id==='business-charge-form';
    if(state.requestBusy||!canUseTools()||(commercial&&(state.route!=='business'||state.dataLoading||state.businessRefreshBusy||state.isVerifying)))return;
    const ctx=businessContext();
    if(commercial&&!isBusinessConfigured(state.business)){notify('Configura tu negocio antes de cobrar.');return;}
    const address=commercial?state.business.wallet_address:state.demo?state.account:(state.virtualCard?.wallet_address||state.account);
    if(!isPublicKey(address)){notify('Vincula una cuenta Stellar antes de generar un cobro.');return;}
    const amount=cleanAmount(commercial?String(data.get('amount')||'').replace(',','.'):data.get('amount'));
    if(!amount){notify('Introduce un importe válido con hasta siete decimales.');return;}
    const concept=String(data.get('concept')||'').trim().slice(0,90);
    state.requestBusy=true;render();
    try {
      const item=await ctx.store.createRequest(ctx.user,{id:uniqueRequestId(),address,amount,assetCode:'XLM',assetIssuer:'',concept,workspace:commercial?'business':'personal'});
      if(!sameBusinessContext(ctx))return;
      if(commercial)state.businessRequests.unshift(item);else state.requests.unshift(item);
      if(commercial){state.businessDraft={amount:'',concept:''};if(state.route==='business'){state.activeRequest=item.id;startBusinessWatch(item.id);}}
      else state.activeRequest=item.id;
      notify('QR de cobro creado. Compártelo con el pagador.');
    }catch(err){if(sameBusinessContext(ctx))notify(errorMessage(err,'No se pudo crear el QR de cobro.'));}
    finally{if(sameBusinessContext(ctx)){state.requestBusy=false;render();}}
    return;
  }
  if(form.id==='create-form') {
    if(!isPublicKey(state.account)) {notify('Vincula una direccion publica antes de cobrar.');return;}
    const amount=cleanAmount(data.get('amount'));
    if(!amount) {notify('Ingresa un monto positivo con hasta siete decimales.');return;}
    const [assetCode,assetIssuer='']=String(data.get('asset')||'XLM:').split(':');
    const concept=String(data.get('concept')||'').trim().slice(0,90);
    const id=uniqueRequestId();
    try {
      const item=await activeStore().createRequest(activeUserId(),{id,address:state.account,amount,assetCode,assetIssuer,concept});
      state.requests.unshift(item);state.activeRequest=item.id;
      render();notify(state.demo?'Solicitud de Testnet guardada solo en este navegador.':'Solicitud guardada en tu cuenta de forma privada.');
    } catch(err){notify(errorMessage(err,'No se pudo crear la solicitud.'));}
    return;
  }
  if(form.id==='smart-quote-form'){
    if(state.route!=='scan'||state.smart.busy)return;
    const m=state.smart.merchant;if(m&&(m.currency!=='BOB'||m.hasSurcharge))return;
    const mode=String(data.get('mode')||'');if(!['sandbox','reference'].includes(mode))return;
    state.smart.mode=mode;state.smart.amount=m?.amount??String(data.get('amount')||'');await loadSmartQuote();return;
  }
  if(form.id==='qr-import-form') {
    try {
      const file=data.get('image');
      const typed=String(data.get('uri')||'').trim();
      if(!file?.size&&typed){await processQrContent(typed);return;}
      if(!file?.size) throw new Error('Selecciona un QR, pega un enlace o introduce un AYNQORA ID.');
      if(file.size>3_000_000||!['image/png','image/jpeg','image/webp'].includes(file.type)) throw new Error('Formato o tamaño de imagen no admitido.');
      const bitmap=await createImageBitmap(file);
      try {
        const content=await readQrFromSource(bitmap);
        if(!content)throw new Error('No se encontró un código QR en la imagen.');
        await processQrContent(content);
      } finally {bitmap.close();}
    }catch(err){notify(errorMessage(err,'No fue posible leer el QR.'));}
    return;
  }
  if(form.id==='business-form') {
    if(state.businessBusy||state.dataLoading||!canUseTools()||state.route!=='business'||!state.businessLoaded)return;
    const ctx=businessContext(),profile={name:String(data.get('name')||''),description:String(data.get('description')||''),category:String(data.get('category')||''),walletAddress:String(data.get('walletAddress')||'')};
    state.businessBusy=true;state.businessProfileDraft=profile;render();
    try{
      const normalized=validateBusinessProfile(profile,[state.account,state.virtualCard?.wallet_address,...state.requests.map(r=>r.address)],state.business);
      if(!isBusinessConfigured(state.business))await fetchAccountSnapshot(normalized.wallet_address);
      if(!sameBusinessContext(ctx))return;
      await ctx.store.saveBusiness(ctx.user,profile);
      const business=await ctx.store.getBusiness(ctx.user);
      if(sameBusinessContext(ctx)){state.business=business;state.businessProfileDraft=null;state.businessProfileOpen=false;notify(state.demo?'Información guardada en este navegador.':'Comercio guardado en tu cuenta.');}
    }catch(err){if(sameBusinessContext(ctx))notify(errorMessage(err,'No se pudo guardar el negocio.'));}
    finally{if(sameBusinessContext(ctx)){state.businessBusy=false;render();}}
    return;
  }
  if(form.id==='send-form') {
    if(state.sending||getPendingTransfer())return;
    state.sendError='';
    const destination=String(data.get('destination')||'').trim().toUpperCase();
    const amount=cleanAmount(data.get('amount'));
    const memo=String(data.get('memo')||'').trim();
    try {
      if(state.recipientCard?.wallet_address!==destination){clearRecipient();state.sendCardId='';}
      state.sendUri=makePaymentUri({address:destination,amount,memo});
      state.sendDestination=destination;state.sendAmount=amount;state.sendMemo=memo;state.sendConfirmed=null;
      render();notify('Enlace de pago listo para revisar en tu billetera.');
    } catch(err){notify(errorMessage(err,'No se pudo preparar el pago.'));}
  }
});
window.addEventListener('hashchange',()=>{
  void stopCamera();
  const wasExplorar=state.demo;
  const next=resolvePage(location.hash,Boolean(state.user),state.authStatus).page;
  if(next!=='scan')resetSmartQr();
  if(next!=='send'&&next!=='pay-card'){clearRecipient();state.sendCardId='';}
  if(next==='pay-card'&&currentCardLink()!==state.recipientCard?.public_id)clearRecipient();
  if(next!=='pay-card')cardLinkEpoch++;
  state.menu=false;state.activeRequest=null;if(state.route!=='scan')state.sendUri='';
  state.authError='';state.authInfo='';
  if(wasExplorar!==(location.hash.startsWith('#/explore/')||location.hash.startsWith('#/demo/')))forgetUserData();
  render();
  if(state.demo&&!wasExplorar)void loadGuestData();
  if(!state.demo&&wasExplorar&&state.user){void loadUserData();void loadAvatar(state.user);}
  if(location.hash.startsWith('#/pay/'))void loadPublicCardLink();
  window.scrollTo(0,0);
});
if (auth.available) {
  auth.subscribe((event) => {
    if (event==='SIGNED_OUT') { assignUser(null);state.recovering=false;render(); }
    else if (event==='PASSWORD_RECOVERY') {
      state.recovering=true;location.hash='#/reset';void synchronizeIdentity();
    } else if (['INITIAL_SESSION','SIGNED_IN','TOKEN_REFRESHED','USER_UPDATED'].includes(event)) {
      setTimeout(()=>void synchronizeIdentity(),0);
    }
  });
}
render();
if(state.demo)void loadGuestData();
if(location.hash.startsWith('#/pay/'))void loadPublicCardLink();
if (auth.available) void synchronizeIdentity();
