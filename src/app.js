import { cardArtwork, weave } from './brand-art.js';
import { icon } from './icons.js';
import { BUSINESS_PERIODS, BUSINESS_STATUSES, businessRows, businessStatus, businessMetrics, businessWeek, formatUnits, businessCsv, BUSINESS_CATEGORIES, isBusinessConfigured, validateBusinessProfile } from './business.js';
import { createAvatarService, prepareAvatar } from './avatar.js';
import { createAuthService } from './auth.js';
import { resolvePage, UUID_PATTERN } from './routes.js';
import { fetchAccountSnapshot, fetchMainnetAccountSnapshot, verifyRequest as lookupConfirmedPayment } from './stellar.js';
import { readQrFromSource } from './qr-reader.js';
import { getLanguage, setLanguage, applyLanguage, localeOptions, i18n, localeTag, errorMessage } from './locale.js';
import { createDataService, REQUEST_AMOUNT_LIMIT_MESSAGE } from './data.js';
import { createGuestStore } from './demo-store.js';
import { connectTestnetWalletWithSelector, sendTestnetPayment, checkTestnetSubmission, enableUsdcTrustline, signServerBuiltTransaction } from './wallet.js';
import { createEscrowController } from './escrow-controller.js';
import { takeReturnHash } from './escrow.js';
import { createVirtualCardService, isVirtualCardId, formatVirtualCardId, virtualCardPayUrl, parseVirtualCardQr } from './virtual-card.js';
import { CARD_THEMES, isCardTheme, normalizeCardTheme, cardThemeInfo } from './card-themes.js';
import { requestTestnetFunding, waitForTestnetAccount } from './funding.js';
import { proveWalletOwnership, signMessageProblem } from './ownership.js';
import { getActiveWalletApi, setActiveWalletApi } from './wallet-kit.js';
import { parseTestnetPaymentUri } from './qr.js';
import { createPaymentWatcher } from './payment-watcher.js';
import {
  createPublicClient, loadPublicRequest, effectiveStatus, renderPayView, drawPayQr, createPayWatcher, payLinkFor,
} from './pay.js';
import { createPricing, DATED_REFERENCES, formatScaled, ORACLE_FAILURE_CODES, PRICING_MESSAGES, WHOLE_AMOUNT_FIAT } from './pricing.js';
import { snapshotActiveInput, restoreActiveInput, createDraftStore } from './input-keeper.js';
import { onboardingScope, loadOnboarding, saveOnboarding, deriveOnboarding, planOnboarding } from './onboarding.js';
import { onboardingPanel, onboardingReopenButton } from './onboarding-view.js';
import { applyKey, clampDecimals, keyFromEvent, normalizeAmount, posDecimals } from './pos.js';
import { posEntry, posWaiting, posPaid, chargeWorkspace } from './pos-view.js';
import {parseMerchantQr,normalizeBob,requestSmartQuote,sampleMerchantQr,QR_ERRORS,QUOTE_ERROR} from './smart-qr.js';
import { walletPaymentUrl, parseWalletPaymentQr, receiveQrPayload, safeQrFilename } from './qr-flow.js';
import {
  isPublicKey, isTransactionHash, cleanAmount, exceedsMaxAmount, formatAmount as localizedAmount, formatDate as localizedDate, formatTime as localizedTime,
  shorten, truncate, countLabel, toastDuration, newAnnouncements, mergeDescribedBy, escapeHtml as e, makePaymentUri, uniqueRequestId, makeMemo,
  explorerAccount, explorerTx, describeExpiry, getUsdcIssuer, USDC_CODE, assertSupportedAsset,
} from './utils.js';

const app = document.querySelector('#app');
const toastNode = document.querySelector('#toast');
const auth = createAuthService(window.AYNQORA_CONFIG || {}, window.supabase);
const database = createDataService(auth);
const cards = createVirtualCardService(auth);
const avatars=createAvatarService(auth);
const guestStore = createGuestStore();
const pricing = createPricing({contract:window.AYNQORA_CONFIG?.reflectorContract,usdToBob:window.AYNQORA_CONFIG?.usdToBobRate});
const activeStore = () => state.demo ? guestStore : database;
const canUseTools = () => state.demo || Boolean(state.user);
const activeUserId = () => state.demo ? null : state.user?.id;
// Snapshot of who is acting. An await may outlive the session (sign-out, switching to explore mode, another
// account), so results are applied only while `isCurrent()` still holds; `store` stays the one that started the call.
function captureSession() {
  const uid=activeUserId(),demo=state.demo;
  return {uid,demo,store:activeStore(),isCurrent:()=>activeUserId()===uid&&state.demo===demo};
}
const getWorkspacePath = () => state.demo ? 'explore' : 'app';
const workspaceUrl = (page='overview') => `#/${getWorkspacePath()}/${page}`;
const desktop = globalThis.matchMedia?.('(min-width: 960px)');
const MOVEMENTS_NAV = ['transactions','Movimientos','activity'];
const NAV = {
  movements: MOVEMENTS_NAV,
  primary: [
    ['overview','Resumen','home'], ['receive','Recibir','request'], ['scan','Pagar','scan'],
    ['send','Enviar','send'], MOVEMENTS_NAV
  ],
  secondary: [
    ['charge','Cobrar','keypad'],
    ['wallet','Billetera','wallet'], ['card','Tarjeta virtual','card']
  ],
  business: [
    ['identity','Mi comercio','store'], ['cashier','Cobrar','keypad'], ['history','Historial de cobros','activity']
  ],
  profile: ['profile','Mi perfil','user'],
  login: ['login','Iniciar sesión','wallet'],
  register: ['register','Crear cuenta','plus']
};
const inWorkspace=()=>canUseTools() && (['business','profile','requests'].includes(state.route) ||
  [...NAV.primary,...NAV.secondary].some(([page])=>page===state.route));
function freshPayState() {
  return {id:'',phase:'loading',request:null,detected:null,busy:false,error:'',watchError:false};
}
const freshPos=()=>({assetKey:'XLM:',currency:'',amount:'',requestId:'',busy:false,quote:null,message:'',helpOpen:false,hashDraft:'',origin:null});
const freshOnboarding=()=>({scope:'',stored:{dismissed:false,completed:false},seenIncomplete:false,review:false,shown:false});
const state = {
  route:'', demo:false, menu:false, activeRequest:null, account:'',
  snapshot:null, isLoading:false, error:'', isVerifying:'', requests:[],
  sendUri:'', sendDestination:'', sendAmount:'', sendMemo:'', sendAssetCode:'XLM', trustlineBusy:false, trustlineMessage:'', trustlineError:'', sendConfirmed:null, sendError:'', sending:false, business:null, dataLoading:false, scanning:false,
  smart:{direction:'pay',mode:'sandbox',amount:'',merchant:null,quote:null,error:'',busy:false,sample:false},
  locale:getLanguage(), publicLookup:'', publicSnapshot:null, publicLoading:false, publicError:'',
  user:null, authStatus:auth.available?'checking':(auth.configured?'unavailable':'unconfigured'),
  authBusy:false, authError:'', authInfo:'', returnTo:'overview', recovering:false,
  fundingBusy:false, fundingMessage:'', fundingError:'',
  pricingDownUntil:0, pricingMessage:PRICING_MESSAGES.unavailable,
  walletVerified:false, ownershipBusy:false, ownershipMessage:'', ownershipError:'',
  paymentReceived:null,
  payId:'', pay:freshPayState(), escrowId:'',
  pos:freshPos(), onboarding:freshOnboarding(),
  virtualCard:null,cardLoading:false,cardIssueBusy:false,cardError:'',cardTheme:'original',cardThemeBusy:false,cardThemePickerOpen:false,
  cardResolveId:'',cardResolveBusy:false,cardResolveError:'',resolvedCard:null,cardPayAmount:'',sendCardId:'',recipientCard:null,recipientPhoto:'',recipientName:'',recipientLookupBusy:false,
  businessRequests:[],businessLoaded:false,businessLoadError:'',businessPeriod:'all',businessStatus:'all',businessQuery:'',businessSearchDraft:'',businessDraft:{amount:'',concept:''},businessProfileOpen:false,businessBusy:false,businessProfileDraft:null,businessRefreshBusy:false,businessAutoId:'',businessVerifyBusy:false,businessVerifyMessage:'',businessVerifyError:'',businessTrustBusy:false,businessTrustMessage:'',businessTrustError:'',
  requestBusy:false,avatarUrl:'',avatarBusy:false,avatarError:'',avatarSharing:false,avatarSharingLoaded:false,avatarSharingBusy:false,publicName:'',profileNameDraft:null,profileNameBusy:false,profileError:'',profileLoading:false,
};
const WATCH_ROUTES=['overview','requests','charge'];
// Values typed in these forms survive any re-render (polling, account refresh, watcher) until the form is submitted.
const drafts=createDraftStore(['create-form','quick-receive-form','send-form','business-form','business-escrow-form','address-form','mainnet-lookup-form','qr-import-form']);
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
// Locale-aware formatting. The language is the current one unless a code ('en') or a BCP-47 tag is passed.
const formatAmount=(value,min=2,max=7,lang=state.locale)=>localizedAmount(value,min,max,lang);
const formatDate=(value,lang=state.locale)=>localizedDate(value,lang);

function notify(message) {
  toastMessage=message;
  const text=i18n(message, state.locale);
  toastNode.textContent = text;
  toastNode.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(hideToast, toastDuration(text));
}
function hideToast() {clearTimeout(toastTimer);toastMessage='';toastNode.classList.remove('show');}
toastNode.addEventListener?.('click',hideToast);
// Persistent polite live region: content injected after load is announced, unlike nodes born with text.
let liveNode=null;
function announce(text) {
  if(!text||typeof document.createElement!=='function'||!document.body?.append)return;
  if(!liveNode){
    liveNode=document.createElement('div');liveNode.id='live-region';liveNode.className='sr-only';
    liveNode.setAttribute('role','status');liveNode.setAttribute('aria-live','polite');liveNode.setAttribute('aria-atomic','true');
    document.body.append(liveNode);
  }
  liveNode.textContent='';
  setTimeout(()=>{liveNode.textContent=text;},50);
}
let announcedTexts=[];
// Field-level error: aria-invalid + visible message linked by aria-describedby, focus moved to the field.
function flagInvalid(form,name,message) {
  const text=i18n(message,state.locale);
  const field=form?.elements?.[name];
  if(!field?.setAttribute||typeof document.createElement!=='function'){notify(message);return;}
  const id=(field.id||name)+'-error';
  let hint=document.getElementById?.(id);
  if(!hint){hint=document.createElement('small');hint.id=id;hint.className='field-error';hint.setAttribute('translate','no');field.parentElement?.append(hint);}
  hint.textContent=text;
  field.setAttribute('aria-invalid','true');
  field.setAttribute('aria-describedby',mergeDescribedBy(field.getAttribute('aria-describedby'),id));
  field.focus?.();
}
function clearInvalid(field) {
  if(field?.getAttribute?.('aria-invalid')!=='true')return;
  const id=(field.id||field.name)+'-error';
  field.removeAttribute('aria-invalid');
  const rest=(field.getAttribute('aria-describedby')||'').split(/\s+/).filter(t=>t&&t!==id).join(' ');
  if(rest)field.setAttribute('aria-describedby',rest);else field.removeAttribute('aria-describedby');
  document.getElementById?.(id)?.remove?.();
}
// Status/alert nodes that are rendered already containing text are not announced by screen readers: relay them.
function announceRenderedAlerts() {
  const nodes=[...(app.querySelectorAll?.('[role="status"],[role="alert"],[data-announce]')||[])]
    .filter(n=>!n.querySelector?.('.loader')&&!n.hasAttribute?.('data-keep-live')&&!n.closest?.('.qr-canvas,.qr'));
  const texts=nodes.map(n=>n.dataset?.announce||n.textContent||'');
  nodes.forEach(n=>{n.removeAttribute?.('role');n.removeAttribute?.('aria-live');});
  const fresh=newAnnouncements(announcedTexts,texts);
  if(fresh.length)announce(fresh.join('. '));
  announcedTexts=texts.map(t=>String(t).trim()).filter(Boolean);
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
  if(needsVerifiedWallet()){notify('Verifica la propiedad de tu billetera antes de emitir la tarjeta.');return;}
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
  if(UUID_PATTERN.test(id.toLowerCase()))return; // a UUID is a stored payment request, handled by the pay page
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
// Each load (private or guest) takes a ticket; a result is applied only while its ticket is still the latest.
let dataLoadSeq=0;
async function loadUserData() {
  const currentUser=state.user;
  if (!currentUser||state.demo) return;
  const seq=++dataLoadSeq;
  state.dataLoading=true;state.cardLoading=true;state.cardError='';render();
  void loadVirtualCard(currentUser);
  try {
    const [wallet, requests, business, businessRequests] = await Promise.all([
      database.getWalletStatus(currentUser.id),database.getRequests(currentUser.id,'personal'),database.getBusiness(currentUser.id),database.getRequests(currentUser.id,'business'),
    ]);
    if(seq!==dataLoadSeq||state.user?.id!==currentUser.id||state.demo)return;
    state.account = isPublicKey(wallet.address) ? wallet.address : '';
    state.walletVerified = Boolean(state.account && wallet.verifiedAt);
    state.requests = requests;
    state.business = business;state.businessRequests=businessRequests;state.businessLoaded=true;state.businessLoadError='';
    if(state.account) void refreshAccount(state.account);
    void escrow.loadMerchant();
  } catch(err) {
    if(seq===dataLoadSeq&&state.user?.id===currentUser.id&&!state.demo){state.error=`${i18n('No se pudo cargar la información privada:',state.locale)} ${i18n(errorMessage(err,'Error de base de datos'),state.locale)}`;state.businessLoadError=state.error;}
  } finally {if(seq===dataLoadSeq){state.dataLoading=false;render();}}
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
  dataLoadSeq++;state.dataLoading=false;
  dropWalletSession();
  paymentWatcher.stop();
  escrow.reset();
  state.paymentReceived = null;
  resetSmartQr();
  stopBusinessWatch();state.businessPeriod='all';state.businessStatus='all';state.businessQuery='';state.businessSearchDraft='';state.businessDraft={amount:'',concept:''};state.businessProfileDraft=null;state.businessProfileOpen=false;state.businessBusy=false;state.businessRefreshBusy=false;state.businessRequests=[];state.businessLoaded=false;state.businessLoadError='';state.businessVerifyBusy=false;state.businessVerifyMessage='';state.businessVerifyError='';state.businessTrustBusy=false;state.businessTrustMessage='';state.businessTrustError='';
  ++avatarGeneration;clearAvatar();state.avatarBusy=false;state.avatarError='';state.avatarSharing=false;state.avatarSharingLoaded=false;state.avatarSharingBusy=false;state.publicName='';state.profileNameDraft=null;state.profileNameBusy=false;state.profileError='';state.profileLoading=false;clearRecipient();state.sendCardId='';
  state.account = ''; state.requests = []; state.snapshot = null;state.isVerifying='';
  state.error = ''; state.sendUri = ''; state.activeRequest = null; state.business=null; state.sendConfirmed=null; state.trustlineMessage=''; state.trustlineError='';state.sendError='';
  state.fundingBusy=false;state.fundingMessage='';state.fundingError='';state.requestBusy=false;
  state.virtualCard=null;state.cardLoading=false;state.cardIssueBusy=false;state.cardError='';state.cardTheme='original';state.cardThemeBusy=false;state.cardThemePickerOpen=false;
  clearTimeout(posPreviewTimer);posPreviewSeq++;
  state.pos=freshPos();state.onboarding=freshOnboarding();
  drafts.clear();
  resetOwnership();
}
// The wallet session (kit adapter) is module-global: it must not outlive the user context that opened it.
function dropWalletSession() {
  const wallet=getActiveWalletApi();
  setActiveWalletApi(null);
  try {Promise.resolve(wallet?.disconnect?.()).catch(()=>{});} catch {/* a wallet that cannot disconnect is simply dropped */}
}
function resetOwnership(verified=false) {
  state.walletVerified=verified;state.ownershipBusy=false;state.ownershipMessage='';state.ownershipError='';
}
async function linkWallet(address) {
  await activeStore().saveWallet(activeUserId(),address);
  const verified=state.demo?false:await database.isWalletVerified(activeUserId(),address);
  state.account=address;state.snapshot=null;state.fundingMessage='';state.fundingError='';
  resetOwnership(verified);
}
const needsVerifiedWallet=()=>!state.demo && Boolean(state.user) && !state.walletVerified;
function assignUser(user) {
  if (user && state.user?.id === user.id) { state.authStatus='authenticated'; return; }
  // Explore mode shows only guest data: just remember the user; hashchange loads the private data on leaving explore.
  if (state.demo) { state.user = user || null; state.authStatus = user ? 'authenticated' : 'anonymous'; return; }
  forgetUserData();
  state.user = user || null;
  state.authStatus = user ? 'authenticated' : 'anonymous';
  if (user) {void loadUserData();void loadAvatar(user);}
}
function userLabel() { return state.demo?i18n('visitante',state.locale):e(state.user?.email?truncate(state.user.email.split('@')[0],32):i18n('Mi cuenta',state.locale)); }

function logo() {return `<img class="logo-img" width="46" height="42" src="./assets/aynqora-original-mark.png" alt="Isotipo original de AYNQORA" /><span class="logo-word">AYNQORA</span>`;}
function route() {
  const resolved = resolvePage(location.hash, Boolean(state.user), state.authStatus);
  state.demo = resolved.guest === true;
  state.payId = resolved.payId || '';
  state.escrowId = resolved.escrowId || '';
  if (resolved.requested) state.returnTo = resolved.requested;
  return resolved.page;
}
function viewUrl(page) {return page === 'landing' ? '#/' : ['login','register','forgot','reset','terms'].includes(page) ? `#/${page}` : workspaceUrl(page);}
const TESTNET_NOTICE='Estás en Stellar Testnet: los activos no tienen valor monetario.';
function avatarMarkup(){return state.avatarUrl?`<img class="avatar-photo" src="${e(state.avatarUrl)}" alt="Foto de perfil">`:e((state.user?.email||'U')[0].toUpperCase());}
function avatarControls(){return state.user&&!state.demo?`<section class="profile-photo-panel"><div class="profile-avatar-large user-avatar">${avatarMarkup()}</div><div class="profile-photo-content"><strong>Foto de perfil</strong><p class="tiny">Añade una imagen. Al cambiarla, la anterior se reemplaza sin guardar versiones.</p><label class="btn btn-outline btn-small profile-upload ${state.avatarBusy?'disabled':''}">${state.avatarBusy?'Procesando...':state.avatarUrl?'Cambiar foto':'Añadir foto'}<input id="profile-photo-input" type="file" accept="image/jpeg,image/png,image/webp" ${state.avatarBusy?'disabled':''}></label>${state.avatarUrl?`<button type="button" class="btn btn-ghost btn-small" data-action="remove-avatar" ${state.avatarBusy?'disabled':''}>Eliminar foto</button>`:''}${state.avatarSharingLoaded?`<label class="avatar-visibility"><input id="avatar-sharing" type="checkbox" ${state.avatarSharing?'checked':''} ${state.avatarSharingBusy?'disabled':''}><span>Mostrar mi foto al recibir pagos</span></label><p class="tiny">Solo usuarios con sesión iniciada que encuentren tu AYNQORA ID podrán ver tu foto. Puedes desactivarlo cuando quieras.</p>`:'' }${state.avatarError?`<p class="tiny" role="alert">${e(state.avatarError)}</p>`:''}</div></section>`:'';}
function workspaceSwitch(){
  const commercial=state.route==='business';
  return `<label class="space-switch">
    ${icon(commercial?'store':'user',18)}
    <select id="workspace-select" aria-label="Espacio de trabajo">
      <option value="overview" ${commercial?'':'selected'}>Personal</option>
      <option value="business" ${commercial?'selected':''}>Business</option>
    </select>
    ${icon('chevron',16)}
  </label>`;
}
const standaloneAuth=()=>!state.user && ['login','register','forgot','reset'].includes(state.route);
const commerceReady=()=>state.businessLoaded&&isBusinessConfigured(state.business);
function header() {
  const workspace=inWorkspace();
  const showMenu=workspace
    ? state.route!=='business'||(desktop?.matches&&commerceReady())||(state.user&&!state.demo)
    : !desktop?.matches&&!standaloneAuth();
  return `<a class="skip-link" href="#main-content">Saltar al contenido</a><header class="site-header">
    <div class="header-inner">
      ${showMenu?`<button type="button" class="icon-button" id="menu-trigger" data-action="toggle-menu" aria-label="Abrir menú" aria-haspopup="dialog" aria-expanded="${state.menu}" ${state.menu?'aria-controls="site-menu"':''}>${icon('menu',21)}<span>Menú</span></button>`:''}
      <a class="logo-link" href="#/" aria-label="AYNQORA, inicio">${logo()}</a>
      <div class="header-spacer"></div>
      <label class="lang-control"><span class="lang-icon">${icon('globe',18)}</span><select id="language-select" name="language" aria-label="Idioma">${localeOptions(state.locale)}</select></label>
      ${workspace?workspaceSwitch():''}
      ${state.user&&!state.demo?`<a class="user-avatar" href="${viewUrl(NAV.profile[0])}" aria-label="${NAV.profile[1]}" ${state.route==='profile'?'aria-current="page"':''}>${avatarMarkup()}</a>`:''}
      ${!workspace&&!standaloneAuth()&&desktop?.matches?`<div class="header-actions">${secondaryLinks()}</div>`:''}
    </div>
  </header>`;
}
function navLinks(items){
  return items.map(([page,label,symbol])=>`<a class="nav-link" data-page="${page}" href="${page==='overview'&&!state.user?'#/explore/overview':viewUrl(page)}" ${state.route===page||(page==='charge'&&state.route==='requests')?'aria-current="page"':''}>${icon(symbol,20)}<span>${label}</span></a>`).join('');
}
function secondaryLinks(){
  const workspace=inWorkspace();
  const signed=state.user&&!state.demo;
  const items=[];
  if(workspace){
    if(state.route!=='business'){
      // On phones the bottom bar keeps four core actions; Movimientos lives in the menu next to Cobrar.
      const [charge,...rest]=NAV.secondary;
      items.push(charge,...(desktop?.matches?[]:[NAV.movements]),...rest);
    }
  }else if(signed){
    items.push(NAV.primary[0]);
  }else{
    items.push(...[NAV.login,NAV.register].filter(([page])=>page!==state.route));
    if(state.route!=='landing')items.push(['overview','Explorar plataforma','home']);
  }
  return navLinks(items)+(signed?`<button type="button" class="nav-link" data-action="signout">${icon('back',20)} Cerrar sesión</button>`:'');
}
function primaryLinks(){
  if(state.route!=='business')return navLinks(desktop?.matches?NAV.primary:NAV.primary.filter(item=>item!==NAV.movements));
  if(!commerceReady())return '';
  return NAV.business.map(([section,label,symbol])=>
    `<button class="nav-link" type="button" data-action="section-jump" aria-controls="merchant-${section}">${icon(symbol,20)}${label}</button>`).join('');
}
function workspaceNav() {
  if (desktop?.matches||!inWorkspace()) return '';
  const links=primaryLinks();
  return links?`<nav class="workspace-nav" aria-label="Acciones frecuentes">${links}</nav>`:'';
}
function drawer() {
  if (!state.menu) return '';
  const primary=desktop?.matches&&inWorkspace()?primaryLinks():'';
  return `<div class="drawer-shade" data-action="close-menu"></div><aside id="site-menu" class="drawer" role="dialog" aria-modal="true" aria-label="Menú de navegación">
    <div class="drawer-top"><div class="drawer-brand">${logo()}</div><button class="icon-button" type="button" data-action="close-menu" aria-label="Cerrar menú">${icon('close')}</button></div>
    <nav class="drawer-nav" aria-label="Menú de navegación">${primary}${secondaryLinks()}</nav>
  </aside>`;
}
function overviewActions(){
  const operations=['scan','send','receive','charge'];
  const pages=desktop?.matches?operations:['charge'];
  const actions=pages.map(key=>[...NAV.primary,...NAV.secondary].find(([page])=>page===key));
  return navLinks(actions);
}
// Never remount an active form, scanner or payment review when crossing a breakpoint.
function refreshNavigation(open=false){
  state.menu=open;
  const chrome=':scope > :is(.site-header,.workspace-nav,.drawer,.drawer-shade)';
  app.querySelectorAll(chrome).forEach(node=>node.remove());
  app.insertAdjacentHTML('afterbegin',header()+drawer()+workspaceNav());
  app.querySelectorAll(chrome).forEach(node=>applyLanguage(node,state.locale));
  const shortcuts=app.querySelector('.overview-actions');
  if(shortcuts){
    shortcuts.innerHTML=overviewActions();
    applyLanguage(shortcuts,state.locale);
  }
  syncOverlays();
  if(open)document.querySelector('.drawer .nav-link')?.focus();
}
function syncOverlays(){
  const locked=!!state.activeRequest || (state.route==='charge'&&posPhase()!=='entry');
  document.body.classList.toggle('no-scroll',state.menu||locked);
  app.querySelectorAll?.(':scope > :is(header,main,footer,.workspace-nav)').forEach(node=>{node.inert=state.menu||locked;});
}
desktop?.addEventListener('change',()=>refreshNavigation());

function footer() {
  return `<footer class="footer"><div class="container footer-inner">
    ${state.route==='charge'?'':`<p class="network-note">${TESTNET_NOTICE}</p>`}
    <div class="footer-links">
      ${state.route==='landing'?`<a href="https://developers.stellar.org/" target="_blank" rel="noopener noreferrer">Documentacion Stellar ${icon('external',14)}</a>`:''}
      <a href="#/terms?privacy">Privacidad</a>
      <a href="#/terms">Términos y condiciones</a>
    </div>
  </div></footer>`;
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
  return `${pageHeader('Información sobre el servicio','Términos y condiciones','Lee estas condiciones para conocer el alcance del servicio, sus funciones y el tratamiento de tus datos.')}<article class="card panel terms-document" aria-label="Términos y condiciones"><p class="terms-version">Versión de prueba · AYNQORA</p>${termsSections.map(([title,body])=>`<section ${title==='Datos personales y privacidad'?'id="privacy" tabindex="-1"':''}><h2>${e(title)}</h2><p>${e(body)}</p></section>`).join('')}<div class="terms-actions"><a class="btn btn-outline btn-small" href="${state.user?'#/app/overview':'#/'}">${icon('back',16)} Volver a AYNQORA</a></div></article>`;
}
let galleryTheme='pearl';
function galleryCards() {
  const index=CARD_THEMES.findIndex(theme=>theme.id===galleryTheme);
  return [2,1,0].map(offset=>cardArtwork(CARD_THEMES[(index+offset)%CARD_THEMES.length].id)).join('');
}
function landing() {
  return `<main id="main-content" tabindex="-1" class="main public-main">
    <section class="hero"><div class="hero-contours" aria-hidden="true">${weave}</div><div class="container hero-grid">
      <div class="hero-copy">
        <h1>Tus pagos,<span>sin fronteras.</span></h1>
        <p class="hero-description">Envía y recibe pagos con QR en Stellar Testnet. Prueba el recorrido completo con fondos sin valor monetario.</p>
        <div class="hero-actions">
          <a class="btn btn-primary" href="${state.user?'#/app/overview':'#/explore/overview'}">${state.user?'Ir a mi panel':'Explorar AYNQORA'} ${icon('arrow',19)}</a>
          <a class="btn btn-outline" href="${state.user?'#/app/scan':'#/explore/scan'}">${icon('scan',20)} Pagar con QR</a>
        </div>
        <button class="text-link how-link" type="button" data-action="scroll-how">Descubre cómo funciona ${icon('chevron',16)}</button>
      </div>
      <div class="collection">
        <a class="cover-link" aria-label="Tarjeta virtual" href="${state.user?'#/app/card':'#/explore/card'}">${galleryCards()}</a>
        <div class="collection-tools">
          <div class="collection-title"><span>Tarjeta virtual</span><strong id="gallery-name" aria-live="polite">${e(cardThemeInfo(galleryTheme).name)}</strong></div>
          <div class="collection-options" role="group" aria-label="Diseños disponibles">
            ${CARD_THEMES.map(theme=>`<button type="button" data-action="preview-design" data-design="${theme.id}" aria-pressed="${galleryTheme===theme.id}" aria-label="${e(theme.name)}" title="${e(theme.name)}"><span class="swatch-${theme.id}"></span></button>`).join('')}
          </div>
        </div>
      </div>
    </div></section>
    <section class="section" id="funciones"><div class="container">
      <nav class="public-tools" aria-label="Qué puedes hacer">
        ${[
          ['send','Enviar un pago','send','Revisa el destino y la comisión antes de firmar.'],
          ['receive','Recibir con QR','request','Comparte tu QR para que el pagador elija el importe.'],
          ['transactions','Movimientos','activity','Consulta los pagos enviados y recibidos en Stellar.'],
          ['wallet','Billetera','wallet','Vincula una dirección pública para ver tus saldos.'],
          ['business','Business','store','Gestiona ventas y cobros con una billetera comercial.']
        ].map(([page,label,symbol,help])=>
          `<a href="#/${state.user?'app':'explore'}/${page}">${icon(symbol,23)}<span>${label}</span><small>${help}</small></a>`).join('')}
      </nav>
    </div></section>
    <section class="section how-section" id="como-funciona"><div class="container">
      <div class="section-heading"><h2>De la solicitud al comprobante.</h2></div>
      <div class="how-grid">
        <div class="how-step"><div class="feature-icon">${icon('wallet',24)}</div><h3>Conecta tu billetera</h3><p>Vincula tu dirección pública para consultar saldos y preparar cobros con Stellar.</p></div>
        <div class="how-step"><div class="feature-icon">${icon('request',24)}</div><h3><a class="text-link" href="#/${state.user?'app':'explore'}/requests">Solicita pagos ${icon('arrow',16)}</a></h3><p>Indica el importe y el concepto. Comparte el QR para que el pagador revise la solicitud.</p></div>
        <div class="how-step"><div class="feature-icon">${icon('check',24)}</div><h3>Confirma en la red</h3><p>Verifica la transacción en Stellar y consulta sus datos comprobables.</p></div>
      </div>
    </div></section>

  </main>`;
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
  return `<div class="auth-layout"><div class="auth-aside"><span class="tag">${icon('shield',15)} Tu espacio AYNQORA</span><h2>El control de tus pagos, en un solo lugar.</h2><p>Solicitudes de cobro, billetera de consulta y movimientos de Stellar Testnet, accesibles con tu sesión.</p>${weave}</div>
    <div class="auth-card card"><h1>${title}</h1><p class="auth-description">${description}</p>
      ${!auth.available?`<div class="notice auth-alert" role="status">${icon('info',18)} <span>El servicio de cuentas no está disponible en este momento. <strong>El espacio público está disponible sin registrarte.</strong></span></div>`:''}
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


    </div>
  </div>`;
}
function authLoading() {return `<div class="auth-loading" role="status"><span class="loader"></span><h2>Comprobando tu sesión</h2><p>Validamos tu acceso antes de abrir las herramientas.</p></div>`;}
function pageHeader(kicker,title,description,right='') {
  return `<div class="page-header"><div><span class="eyebrow">${kicker}</span><h1>${title}</h1>${description?`<p>${description}</p>`:''}</div>${right}</div>`;
}
function empty(message,title='Todavia no hay datos') {
  return `<div class="empty">${icon('wallet',27)}<strong>${title}</strong><p>${message}</p></div>`;
}
// View preferences live only in the current browser tab.
let amountsHidden=false;
const ACTIVITY_PAGE=25;
let activityFilter='all';
let activityQuery='';
function matchesActivity(payment,query) {
  const term=query.trim().toLowerCase();
  return !term || [payment.other,payment.hash,payment.asset,payment.amount,
    formatAmount(payment.amount,2,7,state.locale),formatDate(payment.timestamp,state.locale)]
    .some(value=>String(value??'').toLowerCase().includes(term));
}
let activityLimit=ACTIVITY_PAGE;
function txRows(limit=6,filter='all',query='',{footer=false}={}) {
  if (state.isLoading && !state.snapshot) return '<div class="empty" role="status"><span class="loader"></span> Consultando...</div>';
  if (!state.snapshot?.payments?.length) return empty(state.snapshot?'Aquí verás los pagos que envíes o recibas en Testnet.':state.account?'No se pudo consultar la actividad. Vuelve a intentarlo.':'Vincula una dirección pública para ver tus datos.','Sin movimientos disponibles');
  const matches=state.snapshot.payments.filter(p=>
    (filter==='all'||p.direction===filter) && matchesActivity(p,query));
  const rows=matches.slice(0,limit);
  if (!rows.length && query.trim()) return '<p class="empty">Sin coincidencias. Prueba otra dirección, moneda o importe.</p>';
  if (!rows.length) return '<p class="empty">No hay movimientos de este tipo en la consulta.</p>';
  return `<div class="rowlist">${rows.map(p => {
    const isIn=p.direction==='received';
    return `<a class="transaction-row" href="${explorerTx(p.hash)}" target="_blank" rel="noopener noreferrer" title="Ver en Explorer">
      <span class="transaction-icon ${isIn?'':'sent'}">${icon('arrow',18)}</span>
      <span class="transaction-info"><strong>${isIn?'Pago recibido':'Pago enviado'}</strong><span translate="no" title="${e(p.other)}">${e(shorten(p.other,5,4))}</span></span>
      <span class="tx-date">${e(formatDate(p.timestamp,state.locale))}</span>
      <span class="transaction-amount">${state.route==='overview'&&amountsHidden?'••••':`<strong class="${isIn?'positive':''}">${isIn?'+':'−'}${e(formatAmount(p.amount,2,7,state.locale))} <bdi>${e(p.asset)}</bdi></strong>`}</span>
      <span class="tx-link"><span class="sr-only">Ver en Explorer</span>${icon('external',15)}</span>
    </a>`;
  }).join('')}</div>${footer&&matches.length>rows.length?`<p class="tiny activity-more">${e(i18n(`Mostrando ${rows.length} de ${matches.length}`,state.locale))} <button type="button" class="btn btn-outline btn-small" data-action="more-activity">Ver más</button></p>`:''}`;
}
function activitySummary(filter,query) {
  const n=(state.snapshot?.payments||[]).filter(p=>(filter==='all'||p.direction===filter)&&matchesActivity(p,query)).length;
  return i18n(countLabel(n,'movimiento','movimientos'),state.locale);
}
// First-run guide: step state is derived from real account state; only skip/close choices are stored.
let onboardingView={visible:false,loading:true,mode:'steps',derived:deriveOnboarding()};
const hasUsdcTrustline=()=>{const issuer=usdcIssuerOrEmpty();return Boolean(issuer&&(state.snapshot?.balances||[]).some(b=>b.code===USDC_CODE&&b.issuer===issuer));};
function onboardingStore() {
  const scope=onboardingScope({demo:state.demo,userId:state.user?.id});
  if(state.onboarding.scope!==scope)state.onboarding={...freshOnboarding(),scope,stored:loadOnboarding(scope)};
  return state.onboarding;
}
function updateOnboarding(patch) {
  const current=onboardingStore();
  state.onboarding={...current,...(patch.review===undefined?{}:{review:patch.review}),stored:saveOnboarding(current.scope,patch)};
}
function refreshOnboardingView() {
  if(!canUseTools()){onboardingView={visible:false,loading:true,mode:'steps',derived:deriveOnboarding()};return;}
  const current=onboardingStore();
  const derived=deriveOnboarding({
    demo:state.demo,account:state.account,walletVerified:state.walletVerified,accountActive:Boolean(state.snapshot),
    usdcAvailable:Boolean(usdcIssuerOrEmpty()),usdcEnabled:hasUsdcTrustline(),
    hasCharge:state.requests.some(r=>r.address===state.account),
  });
  const loading=state.dataLoading||state.authStatus==='checking'||(state.isLoading&&!current.shown);
  const plan=planOnboarding({stored:current.stored,derived,loading,seenIncomplete:current.seenIncomplete,review:current.review});
  if(plan.persist)updateOnboarding(plan.persist);
  state.onboarding={...state.onboarding,shown:plan.visible,seenIncomplete:state.onboarding.seenIncomplete||(!loading&&!derived.complete)};
  onboardingView={visible:plan.visible,loading,mode:plan.mode,derived};
}
const onboardingContext=()=>({
  demo:state.demo,account:state.account,refreshing:state.isLoading,
  ownershipBusy:state.ownershipBusy,ownershipMessage:tr(state.ownershipMessage),ownershipError:tr(state.ownershipError),ownershipBlocked:tr(signMessageProblem(getActiveWalletApi())),
  fundingBusy:state.fundingBusy,fundingMessage:tr(state.fundingMessage),fundingError:tr(state.fundingError),
  trustlineBusy:state.trustlineBusy,trustlineMessage:tr(state.trustlineMessage),trustlineError:tr(state.trustlineError),
});
function profilePage(){
  if(!state.user||state.demo)return pageHeader('Cuenta','Mi perfil','Inicia sesión para gestionar tu perfil.');
  const name=state.profileNameDraft??state.publicName;
  return `${pageHeader('Cuenta','Mi perfil','Gestiona tus datos personales y la visibilidad de tu identidad.')}
  <div class="personal-profile-layout">
    <section class="card panel personal-profile-card">
      <div class="personal-profile-heading"><div><h2 translate="no">${e(state.publicName||'AYNQORA')}</h2><p class="tiny">Tu identidad en AYNQORA</p></div></div>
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
function showGuide() {
  const target=document.querySelector('.onboarding') || document.querySelector('[data-action="onboarding-open"]');
  target?.scrollIntoView?.({block:'start'});
}
function overview() {
  const balances = state.snapshot?.balances || [];
  const first=balances.find(b=>b.code==='XLM') || balances[0];
  const shown=first ? `${amountsHidden?'••••':e(formatAmount(first.amount,2,7,state.locale))} <span class="balance-unit">${e(first.code)}</span>`:'—';
  const requestsForAccount=state.requests.filter(r=>r.address===state.account&&r.status==="pending"&&!isExpiredPending(r));

  const guide=onboardingView;
  const headerActions=`<div class="page-actions">${!guide.visible&&!guide.loading?onboardingReopenButton():''}${state.account?`<button class="btn btn-outline btn-small" data-action="refresh" ${state.isLoading?'disabled':''}>${state.isLoading?'<span class="loader"></span>':icon('refresh',17)} Actualizar</button>`:''}</div>`;
  return `${pageHeader('Tu espacio financiero','Resumen','Consulta tus saldos, cobros y movimientos en Stellar Testnet.',headerActions)}

  ${paymentBanner()}
  ${state.error ? `<div class="notice error status-banner" role="alert">${icon('info')} ${e(state.error)}</div>`:''}
  <section class="account-hero">
    <div class="balance-hero">
      <div class="balance-label"><p>${state.account?'Saldo de prueba · Testnet':'Stellar Testnet'}</p>
        ${first&&state.account?`<button id="amount-visibility" type="button" data-action="toggle-amounts" aria-label="${amountsHidden?'Mostrar importes del resumen':'Ocultar importes del resumen'}" title="${amountsHidden?'Mostrar importes del resumen':'Ocultar importes del resumen'}">${icon(amountsHidden?'eyeOff':'eye',19)}</button>`:''}
      </div>
      <h2>${state.isLoading?'<span class="loader"></span> Consultando...':state.account?shown:'Conecta tu billetera'}</h2>
      ${state.account?`<button type="button" class="account-copy" data-action="copy" data-copy="${e(state.account)}" aria-label="Copiar dirección">
        <span translate="no">${e(shorten(state.account,9,7))}</span>${icon('copy',16)}
      </button>`:'<p>Vincula una dirección pública para ver tus datos.</p>'}
      <div class="hero-bottom">
        <a href="#/app/wallet" class="btn btn-outline btn-small">${icon('wallet',17)} ${state.account?'Billetera':'Vincular billetera'}</a>
        <div class="overview-actions">${overviewActions()}</div>
      </div>
    </div>
    <a class="overview-card" href="${workspaceUrl('card')}">
      ${cardArtwork(normalizeCardTheme(state.cardTheme))}
      <span class="overview-card-label">Tarjeta virtual ${icon('arrow',17)}</span>
    </a>

  </section>
  <div class="dashboard-bottom">
    <article class="card panel"><div class="card-head"><h2>Movimientos recientes</h2><a class="text-link" href="#/app/transactions">Ver todos ${icon('arrow',15)}</a></div>${state.account?txRows(3):'<p class="tiny">Sin movimientos disponibles</p>'}</article>
    <article class="card panel stellar-card"><div class="card-head"><h2>Solicitudes pendientes</h2>${state.account?`<span class="list-count" title="Solicitudes pendientes">${requestsForAccount.length}</span>`: ''}<a class="text-link" href="#/app/requests">Ver todas ${icon('arrow',15)}</a></div>
      ${requestsForAccount.length ? `<div class="request-preview-list">${requestsForAccount.slice(0,3).map(r=>`<button type="button" class="request-preview" data-action="details" data-id="${e(r.id)}"><span><strong>${amountsHidden?'••••':e(formatAmount(r.amount,2,7,state.locale))} ${e(r.assetCode)}</strong><small ${r.concept?`translate="no" title="${e(r.concept)}"`:''}>${e(r.concept||'Solicitud de cobro')}</small></span>${requestTag(r,'Verificado')}</button>`).join('')}</div>`:`<p class="tiny">Sin solicitudes pendientes</p>`}
      ${requestsForAccount.length?`<p class="tiny request-guidance">${state.demo?'Consulta Stellar para comprobar las solicitudes guardadas en este dispositivo. Para conciliación asociada a una cuenta, inicia sesión.':'Solicitudes asociadas a tu cuenta; la verificación exige confirmación en blockchain y en el servidor.'}</p>`:''}
    </article>
  </div>
  ${guide.visible?onboardingPanel({derived:guide.derived,mode:guide.mode,...onboardingContext()}):''}`;
}
const PRICING_DOWN_MS=60000;
const pricingDown=()=>Date.now()<state.pricingDownUntil;
const tr=text=>i18n(text,state.locale);
function currencyOptions() {
  const off=pricingDown()?' disabled':'';
  return `<option value="">Mismo activo de la solicitud</option><option value="USD"${off}>USD (dólares)</option><option value="BOB"${off}>BOB (bolivianos)</option><option value="CLP"${off}>CLP (pesos chilenos)</option><option value="CNY"${off}>CNY (yuanes)</option><option value="KRW"${off}>KRW (wones)</option>`;
}
// XLM plus USDC when the issuer is configured and valid (getUsdcIssuer throws otherwise).
function usdcIssuerOrEmpty() {try {return getUsdcIssuer();} catch {return '';}}
function assetOptions() {
  const choices=[{code:'XLM',issuer:''}];
  const usdcIssuer=usdcIssuerOrEmpty();
  if(usdcIssuer)choices.push({code:USDC_CODE,issuer:usdcIssuer});
  const used=new Set();
  return choices.filter(b=>{const k=b.code+':'+b.issuer;if(used.has(k))return false;used.add(k);return true;}).map(b=>`<option value="${e(`${b.code}:${b.issuer}`)}">${e(b.code)}${b.issuer?` (${e(shorten(b.issuer,5,4))})`:''}</option>`).join('');
}
function requests() {
  const list=state.requests.filter(r=>r.address===state.account);
  return chargeWorkspace({
    quickUrl:workspaceUrl('charge'), requestsUrl:workspaceUrl('requests'), active:'requests',
    description:'Consulta el estado de tus cobros o crea una solicitud con importe y concepto.',
    action:list.length?'<button type="button" class="btn btn-outline btn-small" data-action="section-jump" aria-controls="request-history">Ver historial</button>':'',
    content:`${paymentBanner()}
  <div class="dashboard-bottom request-workspace">
    <div class="card form-panel"><div class="card-head"><h3>Nueva solicitud</h3><span class="tag">SEP-7</span></div>
      ${!state.account?`<div class="notice warning" style="margin-bottom:22px">${icon('info')} <span>Primero <a class="text-link" href="#/app/wallet">vincula tu direcci&oacute;n p&uacute;blica</a> para indicar d&oacute;nde recibir los pagos.</span></div>`:''}
      ${state.account&&needsVerifiedWallet()?`<div class="notice warning" style="margin-bottom:22px">${icon('info')} <span>Antes de cobrar, <a class="text-link" href="#/app/wallet">verifica la propiedad de tu billetera</a>.</span></div>`:''}
      <form id="create-form" data-kind="${escrow.kind}">
        ${escrow.kindSwitchHtml()}
        <div class="field"><label for="receive-address">Direcci&oacute;n de destino</label><div class="charge-address"><input id="receive-address" name="address" value="${e(state.account)}" readonly placeholder="Vincula una dirección primero" required />${state.account?`<span class="charge-address-wrap" aria-hidden="true">${e(state.account)}</span>`:''}</div></div>
        <div class="form-grid"><div class="field"><label for="request-amount">Monto</label><input id="request-amount" name="amount" inputmode="decimal" enterkeyhint="done" placeholder="Ej. 25.50" required maxlength="20" aria-describedby="price-preview" /></div><div class="field" data-direct-only><label for="request-asset">Activo</label><select id="request-asset" name="asset">${assetOptions()}</select></div></div>
        <div class="field" data-direct-only><label for="request-currency">Ingresar el monto en</label><select id="request-currency" name="currency">${currencyOptions()}</select><small>El equivalente en el activo se calcula con el oráculo Reflector (Testnet) y la solicitud se guarda en el activo.</small></div>
        <div class="notice price-preview${pricingDown()?' warning':''}" id="price-preview" data-direct-only data-keep-live role="status" aria-live="polite" ${pricingDown()?'':'hidden'}>${icon('info')}<span id="price-preview-text">${pricingDown()?e(state.pricingMessage):''}</span></div>
        <div class="field"><label for="request-concept">Concepto</label><input id="request-concept" name="concept" maxlength="90" placeholder="Ej. Pago de pedido" /><small>La referencia de conciliaci&oacute;n se generar&aacute; autom&aacute;ticamente.</small></div>
        <button class="btn btn-primary full" type="submit" ${!state.account||needsVerifiedWallet()?'disabled':''}>${icon('plus',18)} <span data-direct-only>Crear solicitud de cobro</span><span data-escrow-only>Crear cobro con garantía</span></button>
      </form>
    </div>
    <div id="request-history" tabindex="-1" class="card panel"><div class="card-head"><h3>Historial de cobros</h3><span class="tag gray">${e(i18n(countLabel(list.length,'registrada','registradas'),state.locale))}</span></div>
      ${list.length?`<div class="request-list">${list.slice(0,15).map(r=>`<article class="request-item${isExpiredPending(r)?' expired':''}" style="border:1px solid var(--line);border-radius:16px"><div>${requestTag(r,'Pago verificado')}<h3>${e(formatAmount(r.amount,2,7,state.locale))} ${e(r.assetCode)}</h3><p><span ${r.concept?'translate="no"':''}>${e(r.concept||'Solicitud de pago')}</span><br>${e(formatDate(r.createdAt,state.locale))}${expiryLine(r)}</p></div><div class="request-actions"><button class="btn btn-outline btn-small" data-action="details" data-id="${e(r.id)}">${icon('external',14)} Ver</button>${state.demo?'':`<button class="btn btn-outline btn-small" data-action="share" data-id="${e(r.id)}">${icon('send',14)} Compartir enlace</button>`}<button class="btn btn-soft btn-small" data-action="verify" data-id="${e(r.id)}" ${state.isVerifying===r.id?'disabled':''}>${state.isVerifying===r.id?'<span class="loader"></span>':icon('refresh',14)} Verificar</button></div></article>`).join('')}</div>`:empty(state.demo?'Crea una solicitud; se guardará en este navegador.':'Crea una solicitud y quedará guardada de forma privada en tu cuenta.','Sin solicitudes todav\u00eda')}
    </div>
  </div>
  <div class="escrow-section">${escrow.panelHtml()}</div>`,
  });
}
function sendAssetOptions() {
  const options=['XLM'];
  if(usdcIssuerOrEmpty())options.push(USDC_CODE);
  return options.map(code=>`<option value="${code}"${code===state.sendAssetCode?' selected':''}>${code}</option>`).join('');
}
// Issuer for an asset code; assertSupportedAsset still validates the pair before use.
const issuerFor=code=>code===USDC_CODE?usdcIssuerOrEmpty():'';
function showReview() {
  const review=document.querySelector('.transfer-review');
  review?.focus?.({preventScroll:true});
  review?.scrollIntoView?.({block:'start'});
}
function sendPage() {
  const pending=getPendingTransfer();
  return `${pageHeader('Transferencias','Enviar un pago','Elige el destinatario, revisa la operación y autorízala en tu billetera conectada.')}
  <div class="card form-panel narrow">
    <div class="source-line"><div class="card-head"><h3>Datos de la transferencia</h3><span class="tag gold">Stellar Testnet</span></div>
    <p class="tiny" style="margin-bottom:18px">Billetera remitente: ${state.account?e(shorten(state.account,14,12)):'no vinculada'}. Solo se permiten cuentas de destino activas en Testnet.</p>
    ${!state.account?`<a class="text-link link-source" href="${workspaceUrl('wallet')}">${icon('wallet',17)} Vincular billetera</a>`:''}
    </div>
    <div class="field ayn-card-lookup"><label for="send-card-id">Número de tarjeta AYNQORA (opcional)</label><div class="ayn-card-lookup-row"><input id="send-card-id" value="${e(state.sendCardId)}" placeholder="AYN-..." maxlength="24" autocomplete="off" autocapitalize="none" autocorrect="off" spellcheck="false" /><button type="button" class="btn btn-outline" data-action="resolve-send-card" ${state.recipientLookupBusy||state.sending?'disabled':''}>${state.recipientLookupBusy?'Consultando...':'Buscar destinatario'}</button></div></div>
    ${recipientMarkup(state.recipientCard,state.sendDestination.trim().toUpperCase())}
    <form id="send-form">
      <div class="field"><label for="send-dest">Destinatario (G...)</label><input id="send-dest" name="destination" value="${e(state.sendDestination||'')}" placeholder="G..." maxlength="56" required autocomplete="off" autocapitalize="none" autocorrect="off" spellcheck="false" /></div>
      <div class="form-grid transfer-amount"><div class="field"><label for="send-amount">Monto</label><input id="send-amount" name="amount" value="${e(state.sendAmount||'')}" inputmode="decimal" enterkeyhint="done" placeholder="1.00" required /></div><div class="field"><label for="send-asset">Activo</label><select id="send-asset" name="asset">${sendAssetOptions()}</select></div></div>
      <div class="field"><label for="send-memo">Memo opcional</label><input id="send-memo" name="memo" value="${e(state.sendMemo||'')}" maxlength="28" /></div>
      <button class="btn btn-primary" type="submit" ${!state.account||state.sending||pending?'disabled':''}>${icon('check',18)} Revisar transferencia</button>
    </form>
    ${state.sendUri&&!pending?`<div class="transfer-review" tabindex="-1" role="region" aria-label="Revisión de la transferencia">
      <span class="tag gray">Revisión de la transferencia</span><h3>${e(formatAmount(state.sendAmount))} ${e(state.sendAssetCode)} (Testnet)</h3>
      <p>Desde: <strong>${state.account?e(shorten(state.account,14,12)):i18n('Sin billetera vinculada',state.locale)}</strong></p>
      <p>Hacia: <strong>${e(state.sendDestination)}</strong></p>
      ${recipientMarkup(state.recipientCard,state.sendDestination)}
      <p>Memo: <strong ${state.sendMemo?'translate="no"':''}>${e(state.sendMemo||'Ninguno')}</strong></p>
      <p class="fee-note">Antes de firmar, comprueba la comisión de Stellar y el total final en tu billetera.</p>
      <div class="form-buttons">
      ${!state.account?`<a class="btn btn-primary" href="${workspaceUrl('wallet')}">${icon('wallet',17)} Vincular billetera</a>`:''}
      <button type="button" class="btn btn-primary" data-action="sign-transfer" ${!state.account||state.sending?'disabled':''}>${state.sending?'<span class="loader"></span>':icon('shield',17)} Firmar y enviar con tu billetera</button>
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
 return `<section class="card panel smart-panel" id="smart-panel" tabindex="-1" aria-label="Smart QR">
  <div class="card-head"><div><h2>Conversión BOB / XLM</h2></div><span class="tag gray">Sin liquidación real</span></div>
  <p class="tiny">Solo puedes consultar equivalencias. No se enviará dinero ni se comprarán XLM.</p>
  <div class="smart-switch" role="group" aria-label="Dirección de conversión">
    <button type="button" class="btn ${s.direction==='pay'?'btn-primary':'btn-outline'}" data-action="smart-direction" data-direction="pay" aria-pressed="${s.direction==='pay'}">Pagar QR con XLM</button>
    <button type="button" class="btn ${s.direction==='buy'?'btn-primary':'btn-outline'}" data-action="smart-direction" data-direction="buy" aria-pressed="${s.direction==='buy'}">Comprar XLM con BOB</button>
  </div>
  ${m?`<div class="smart-merchant"><div><span class="tiny">Datos del QR (no verificados)</span><h3 translate="no">${e(m.merchant)}</h3><small translate="no">${e(m.city)} · ${e(m.country)} · ${e(m.currency)}</small></div><button type="button" class="btn btn-outline btn-small" data-action="smart-clear">Quitar QR</button></div>`:''}
  ${unavailable?`<p class="tiny" role="alert">${m.hasSurcharge?'Este QR contiene recargos que todavía no se pueden calcular.':QR_ERRORS.currency}</p>`:`
  <form id="smart-quote-form">
    <div class="form-grid">
      <div class="field"><label for="smart-bob-amount">Importe en bolivianos</label><div class="amount-entry"><input id="smart-bob-amount" name="amount" inputmode="decimal" enterkeyhint="done" maxlength="12" placeholder="50.00" value="${e(s.amount)}" ${locked?'readonly':''} ${s.busy?'disabled':''} required/><span aria-hidden="true">BOB</span></div></div>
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

function qrShortcuts() {
  return `<div class="qr-shortcuts">
    <button type="button" class="text-link" data-action="jump-quote" aria-controls="smart-panel">Conversión BOB / XLM</button>
  </div>`;
}
function scanPage() {
  return `${pageHeader('Pagos','Pagar con QR','Escanea códigos Stellar o QR de pago compatibles y calcula su conversión.',qrShortcuts())}
  
  <div class="qr-pay-layout">
    <div class="qr-methods">
    <section class="qr-scan-panel">
      <div class="scanner-window">
        <div class="qr-scan-icon">${icon('scan',31)}</div>
        <video id="qr-video" autoplay muted playsinline style="display:${state.scanning?'block':'none'}"></video>
      </div>
      <h2>Apunta la cámara al código</h2>
      
      <div class="qr-scan-controls">
        <button type="button" class="btn btn-primary" data-action="start-camera" ${state.scanning||state.smart.busy?'disabled':''}>${icon('scan',18)} ${state.scanning?'Escaneando...':'Activar cámara'}</button>
        <button type="button" class="btn btn-outline" data-action="stop-camera" ${!state.scanning?'disabled':''}>Detener</button>
      </div>

      <p class="tiny">Compatible con tarjetas AYNQORA, Stellar SEP-7 y QR de comercio EMV con moneda identificable.</p>
    </section>
    <section class="qr-input-panel" aria-label="Importar o pegar">
      <form id="qr-import-form" class="qr-import-simple">
        <div class="field">
          <label class="qr-upload" for="qr-file">
            ${icon('scan',20)} Seleccionar una imagen QR
            <input type="file" name="image" id="qr-file" accept="image/png,image/jpeg,image/webp"/>
          </label>
          <small>Al seleccionarla se procesa automáticamente.</small>
        </div>
        <div class="field">
          <label for="qr-text">Contenido del código QR</label>
          <textarea name="uri" id="qr-text" rows="2" placeholder="AYN-..., SEP-7 o QR de pago" maxlength="2048" autocomplete="off"></textarea>
        </div>
        <button class="btn btn-outline" type="submit">${icon('search',17)} Buscar destinatario</button>
      </form>
      
    </section>
    </div>
    ${smartPanel()}
  </div>`;
}
function transactions() {
  return `${pageHeader('Actividad','Movimientos','Transacciones consultadas directamente desde Stellar Testnet.',`<button class="btn btn-outline btn-small" data-action="refresh" ${state.isLoading||!state.account?'disabled':''}>${icon('refresh',16)} Actualizar</button>`)}
    ${state.error?`<div class="notice error status-banner" role="alert">${icon('info')} ${e(state.error)}</div>`:''}
    <section class="activity-ledger" aria-label="Pagos registrados en la red">
      ${state.snapshot?.payments?.length?`<div class="ledger-tools">
        <div class="ledger-filter" role="group" aria-label="Filtrar movimientos">
          ${[['all','Todos'],['received','Recibidos'],['sent','Enviados']].map(([value,label])=>
            `<button type="button" data-action="filter-activity" data-filter="${value}" aria-pressed="${activityFilter===value}">${label}</button>`).join('')}
        </div>
        <label class="activity-search">${icon('search',18)}
          <input type="search" name="activity" id="activity-search" aria-label="Buscar movimientos" placeholder="Dirección, moneda o importe…" maxlength="96" autocomplete="off" spellcheck="false" value="${e(activityQuery)}">
        </label>
      </div>`:''}
      <div id="activity-results">${txRows(activityLimit,activityFilter,activityQuery,{footer:true})}</div>
      ${state.snapshot?`<p class="tiny activity-total">${e(i18n(countLabel(state.snapshot.payments.length,'movimiento consultado','movimientos consultados'),state.locale))}</p>`:''}
      ${!state.account?`<a class="btn btn-primary" href="${workspaceUrl('wallet')}">Vincular billetera</a>`:''}
    </section>
    <p class="tiny" style="margin-top:15px">Se muestran hasta 25 operaciones de tipo pago asociadas a la cuenta. La consulta no incluye todas las operaciones de contratos, trades o ajustes de red.</p>`;
}

function fundingPanel() {
  return `<section class="card panel funding-panel" aria-label="Fondos de Stellar Testnet">
    <div class="card-head"><div><h3 role="heading" aria-level="2">Añadir fondos de prueba</h3></div><span class="tag">XLM de Testnet</span></div>
    <p class="tiny funding-intro">Activa una nueva cuenta mediante Friendbot.</p>
    ${!state.account ? `<div class="notice">${icon('info',18)} Primero vincula una dirección pública Stellar en Billetera.</div>`
      : state.demo ? `<div class="notice">${icon('info',18)} Para solicitar fondos, inicia sesión y vincula esta dirección a tu cuenta.</div><a class="btn btn-outline funding-signin" href="#/login">Iniciar sesión</a>`
      : !state.walletVerified ? `<div class="notice">${icon('info',18)} Verifica la propiedad de esta billetera para solicitar fondos de prueba.</div>`
      : `<div class="funding-actions">
          ${state.snapshot ? `<span class="tag confirmed">${icon('check',15)} Cuenta activa</span>`
             : `<button class="btn btn-primary" type="button" data-action="fund-testnet" ${state.fundingBusy || state.isLoading ? 'disabled' : ''}>${state.fundingBusy ? '<span class="loader"></span>' : icon('wallet',18)} ${state.fundingBusy ? 'Activando cuenta...' : 'Solicitar XLM gratis'}</button>`}
          <button class="btn btn-outline" type="button" data-action="refresh" ${state.fundingBusy || state.isLoading ? 'disabled' : ''}>${icon('refresh',16)} Actualizar saldo</button>
        </div>`}
    ${state.fundingMessage ? `<p class="funding-feedback" role="status">${icon('check',17)} ${e(state.fundingMessage)}</p>` : ''}
    ${state.fundingError ? `<p class="funding-feedback funding-error" role="alert">${icon('info',17)} ${e(state.fundingError)}</p>` : ''}
  </section>`;
}
function ownershipPanel() {
  if (state.demo || !state.user || !state.account) return '';
  const walletProblem=state.walletVerified?'':signMessageProblem(getActiveWalletApi());
  return `<section class="card panel ownership-panel" aria-label="Propiedad de la billetera">
    <div class="card-head"><div><h3 role="heading" aria-level="2">Propiedad de la billetera</h3></div>${state.walletVerified?`<span class="tag confirmed">${icon('check',15)} Verificada</span>`:`<span class="tag pending">Sin verificar</span>`}</div>
    ${state.walletVerified
      ? `<p class="tiny">Demostraste que controlas esta dirección. Ya puedes crear solicitudes de cobro y solicitar fondos de prueba.</p>`
      : walletProblem
      ? `<div class="notice warning" role="alert">${icon('info',18)} <span>${e(walletProblem)}</span></div>`
      : `<p class="tiny">Firma un mensaje con tu billetera para demostrar que esta dirección es tuya. La firma no autoriza pagos ni mueve fondos.</p>
        <dl class="ownership-summary">
          <div><dt>Cuenta que autorizas</dt><dd>${e(state.user.email||state.user.id)}</dd></div>
          <div><dt>Sitio</dt><dd>${e(globalThis.location?.host||'')}</dd></div>
          <div><dt>Dirección</dt><dd>${e(shorten(state.account,9,7))}</dd></div>
        </dl>
        <p class="tiny">Comprueba en tu billetera que el mensaje muestra esta misma cuenta y este sitio antes de firmar. Si no coinciden, cancela.</p>
        <div class="form-buttons"><button class="btn btn-primary" type="button" data-action="verify-ownership" ${state.ownershipBusy?'disabled':''}>${state.ownershipBusy?'<span class="loader"></span>':icon('shield',17)} ${state.ownershipBusy?'Esperando firma...':'Verificar propiedad'}</button></div>`}
    ${state.ownershipMessage?`<p class="funding-feedback" role="status">${icon('check',17)} ${e(state.ownershipMessage)}</p>`:''}
    ${state.ownershipError?`<p class="funding-feedback funding-error" role="alert">${icon('info',17)} ${e(state.ownershipError)}</p>`:''}
  </section>`;
}
function usdcPanel() {
  const issuer=usdcIssuerOrEmpty();
  if(!issuer)return `<section class="card panel usdc-panel" aria-label="USDC de Testnet"><div class="card-head"><div><h3 role="heading" aria-level="2">USDC de Testnet</h3></div></div><div class="notice warning">${icon('info',18)} El emisor de USDC no est&aacute; configurado en esta instalaci&oacute;n.</div></section>`;
  const usdc=(state.snapshot?.balances||[]).find(b=>b.code===USDC_CODE&&b.issuer===issuer);
  return `<section class="card panel usdc-panel" aria-label="USDC de Testnet">
    <div class="card-head"><div><h3 role="heading" aria-level="2">USDC de Testnet</h3></div>${usdc?`<span class="tag confirmed">${icon('check',15)} USDC habilitado</span>`:`<span class="tag pending">USDC sin habilitar</span>`}</div>
    <p class="tiny funding-intro">Cobra en un activo estable. Para recibir o enviar USDC tu cuenta necesita una l&iacute;nea de confianza con el emisor de Circle; se firma en tu billetera y reserva 0.5 XLM.</p>
    ${state.account?`<div class="asset"><span>Saldo USDC</span><strong>${e(formatAmount(usdc?.amount??'0',2,7,state.locale))}</strong><span title="${e(issuer)}">${e(i18n(`Emisor: ${shorten(issuer,5,5)}`,state.locale))}</span></div>`:`<div class="notice">${icon('info',18)} Primero vincula una direcci&oacute;n p&uacute;blica Stellar en Billetera.</div>`}
    ${state.account&&state.snapshot&&!usdc?`<div class="funding-actions"><button class="btn btn-primary" type="button" data-action="enable-usdc" ${state.trustlineBusy||state.isLoading?'disabled':''}>${state.trustlineBusy?'<span class="loader"></span>':icon('wallet',18)} ${state.trustlineBusy?'Esperando firma...':'Habilitar USDC'}</button></div>`:''}
    ${state.account&&usdc?`<p class="tiny">Para conseguir USDC de prueba, usa el faucet de Circle y elige Stellar Testnet.</p><a class="btn btn-outline btn-small" href="https://faucet.circle.com" target="_blank" rel="noopener noreferrer">${icon('external',14)} Abrir faucet de Circle</a>`:''}
    ${state.trustlineMessage?`<p class="funding-feedback" role="status">${icon('check',17)} ${e(i18n(state.trustlineMessage,state.locale))}</p>`:''}
    ${state.trustlineError?`<p class="funding-feedback funding-error" role="alert">${icon('info',17)} ${e(i18n(state.trustlineError,state.locale))}</p>`:''}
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
        <div class="qr-flow-top"><div><h2>Tu QR de recepción</h2></div><span class="tag">Stellar Testnet</span></div>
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
        <h2>Crear QR de cobro</h2>
        <p class="tiny">Indica un importe y crearemos una solicitud SEP-7 con una referencia única para comprobar el pago.</p>
        <form id="quick-receive-form" class="qr-quick-form">
          <div class="field"><label for="quick-receive-amount">Monto en XLM de Testnet</label><input id="quick-receive-amount" name="amount" type="text" inputmode="decimal" enterkeyhint="done" maxlength="20" placeholder="Ej. 12.50" autocomplete="off" required ${!destination||state.requestBusy?'disabled':''}/></div>
          <div class="field"><label for="quick-receive-concept">Concepto (opcional)</label><input id="quick-receive-concept" name="concept" type="text" maxlength="90" placeholder="Ej. Compra" autocomplete="off" ${!destination||state.requestBusy?'disabled':''}/></div>
          <button class="btn btn-primary" type="submit" ${!destination||state.requestBusy||needsVerifiedWallet()?'disabled':''}>${state.requestBusy?'<span class="loader"></span>':icon('request',18)} ${state.requestBusy?'Creando solicitud...':'Generar QR de cobro'}</button>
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
        <form id="wallet-payment-form"><div class="field"><label for="wallet-pay-amount">Monto en XLM de Testnet</label><input id="wallet-pay-amount" name="amount" type="text" inputmode="decimal" enterkeyhint="done" maxlength="20" placeholder="Ej. 5.00" required autocomplete="off" /></div>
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
  function unavailable(){
    element.textContent='QR temporalmente no disponible. Usa Copiar enlace.';
    element.setAttribute?.('role','status');
    element.removeAttribute?.('aria-label');
    const download=document.querySelector('[data-qr-target="receive-qr"]');
    if(download)download.disabled=true;
  }
  if(typeof window.QRCode!=='function') return unavailable();
  try {
    element.replaceChildren();
    new window.QRCode(element,{text:qr.payload,width:220,height:220,colorDark:'#102d43',colorLight:'#ffffff',correctLevel:window.QRCode.CorrectLevel?.M});
  }catch {unavailable();}
}


function cardThemePicker() {
  const current=normalizeCardTheme(state.cardTheme);
  const saved=Boolean(state.virtualCard);
  return `<section class="card panel ayn-theme-section" aria-label="Selector de diseños de tarjeta virtual">
    <div class="ayn-theme-top"><div><h3 class="sr-only" role="heading" aria-level="2">Elige tu diseño</h3></div><span class="tag" role="status">${state.cardThemeBusy?'Guardando...':saved?'Diseño vinculado a tu cuenta':'Vista previa'}</span></div>
    <div class="ayn-theme-gallery" role="group" aria-label="Diseños disponibles">
      ${CARD_THEMES.map(theme=>`<button type="button" class="ayn-theme-option ${theme.id===current?'selected':''}" data-action="choose-card-theme" data-theme="${theme.id}" aria-pressed="${theme.id===current}" aria-label="${e(i18n(theme.name,state.locale))}. ${e(i18n(theme.description,state.locale))}" ${state.cardThemeBusy||state.cardLoading?'disabled':''}>
        <span class="ayn-card-visual ayn-card-thumbnail theme-${theme.id}" aria-hidden="true">
          <span class="ayn-theme-thumb-top"><span class="ayn-theme-thumb-brand"><img src="./assets/aynqora-original-mark.png" width="22" height="22" alt="" /> AYNQORA</span><span class="ayn-theme-thumb-network">TESTNET</span></span>
          ${weave}
          <span class="ayn-theme-thumb-bottom">TARJETA VIRTUAL <span>AYNQORA ID</span></span>
        </span>
        <span class="ayn-theme-info"><strong>${e(theme.name)}</strong><span>${e(theme.description)}</span></span>
        <span class="ayn-theme-check" aria-hidden="true">${icon('check',15)}</span>
      </button>`).join('')}
    </div>
    <p class="tiny ayn-theme-note">Cambiar el diseño conserva tu identificador, tu dirección y tu QR.</p>
    <p class="tiny ayn-theme-note">${state.demo?'Explora los diseños. Inicia sesión para guardar tu elección.':saved?'Tu diseño elegido se guarda en Supabase y se mostrará al volver a entrar.':'El diseño seleccionado se guardará al obtener tu tarjeta virtual.'}</p>
  </section>`;
}
function virtualCardPage() {
  const card=state.virtualCard;
  const shareUrl=card?virtualCardPayUrl(card.public_id,location.origin):'';
  return `${pageHeader('AYNQORA ID','Tarjeta virtual','Tu identidad pública para recibir pagos sin compartir una dirección Stellar extensa.')}
    
    <section class="ayn-card-grid">
      <div class="ayn-card-panel">
        <span class="tag">Identidad de pago, sin funciones bancarias</span>
        <h2>${card?'Tu tarjeta está lista':'Recibe pagos con tu AYNQORA ID'}</h2>
        <p class="tiny">Comparte tu AYNQORA ID o su código QR para recibir pagos.</p>
        ${!card&&state.account?`<a class="text-link card-receive-link" href="${workspaceUrl('receive')}">${icon('scan',18)} Recibir con QR</a>`:''}
        ${state.demo?`<div class="notice">${icon('info',18)} Inicia sesión para obtener una tarjeta virtual permanente.</div><a class="btn btn-primary" href="#/login">Iniciar sesión</a>`
          :state.cardLoading?`<div class="notice"><span class="loader"></span> Consultando la tarjeta de tu cuenta...</div>`
          :card?`
              <div class="ayn-card-actions"><a class="btn btn-primary" href="${workspaceUrl('receive')}">${icon('request',17)} Recibir pago</a><button class="btn btn-outline" data-action="copy" data-copy="${e(card.public_id)}">${icon('copy',17)} Copiar ID</button><button class="btn btn-outline" data-action="share-qr" data-payload="${e(shareUrl)}">${icon('send',17)} Compartir</button><button class="btn btn-outline" data-action="download-qr" data-qr-target="ayn-virtual-card-qr" data-qr-name="card">${icon('external',17)} Descargar QR</button></div>
              <div class="ayn-card-linked"><span>Destino de los pagos</span><code>${e(card.wallet_address)}</code></div>
              `
          :!state.account?`<div class="notice warning">${icon('info',18)} Antes de emitirla debes vincular tu dirección pública Stellar Testnet.</div><a href="#/app/wallet" class="btn btn-primary">Vincular billetera</a>`
          :needsVerifiedWallet()?`<div class="notice warning" role="alert" data-card-needs-verification>${icon('info',18)} Para emitir tu tarjeta primero debes demostrar que controlas esta billetera con una firma. Vincularla no basta.</div>
             <div class="ayn-card-linked"><span>Dirección pendiente de verificar</span><code>${e(state.account)}</code></div>
             <a class="btn btn-primary" href="#/app/wallet">${icon('shield',17)} Verificar propiedad</a>`
          :`<div class="notice">${icon('check',18)} Billetera verificada. El número y el destino quedarán fijos tras la emisión.</div>
             <div class="ayn-card-linked"><span>Dirección que quedará asociada</span><code>${e(state.account)}</code></div>
             <button class="btn btn-primary ayn-issue-button" type="button" data-action="issue-virtual-card" ${state.cardIssueBusy?'disabled':''}>${state.cardIssueBusy?'<span class="loader"></span>':icon('card',19)} ${state.cardIssueBusy?'Emitiendo tarjeta...':'OBTENER TARJETA VIRTUAL'}</button>`}
        ${state.cardError?`<div class="notice error" role="alert">${icon('info',18)} ${e(state.cardError)}</div>`:''}
      </div>
      <div class="ayn-card-display">
        <div class="ayn-card-visual theme-${normalizeCardTheme(state.cardTheme)} ${card?'issued':'not-issued'}">
          <div class="ayn-card-visual-head"><span class="ayn-card-wordmark"><img class="ayn-card-brand-mark" src="./assets/aynqora-original-mark.png" width="42" height="40" alt="" /> AYNQORA</span><span class="ayn-card-network">TESTNET</span></div>
          <div class="ayn-card-visual-mid"><span>IDENTIFICADOR DE PAGO</span><strong>${card?e(formatVirtualCardId(card.public_id)):'AYN  ••••  ••••  ••••  ••••  ••••'}</strong></div>
          <div class="ayn-card-visual-bottom"><div><span>TITULAR</span><strong translate="no">${e(state.user?.email?truncate(state.user.email.split('@')[0],22):'AYNQORA')}</strong></div><div><span>RED</span><strong>Stellar Testnet</strong></div></div>
          ${weave}
        </div>
        <div class="ayn-card-actions"><button class="btn btn-outline" type="button" id="ayn-card-theme-trigger" data-action="toggle-card-themes" aria-expanded="${state.cardThemePickerOpen}" aria-controls="ayn-card-theme-picker"><span class="theme-action">DECIDE TU DISEÑO</span><strong>${e(cardThemeInfo(state.cardTheme).name)}</strong> ${icon(state.cardThemePickerOpen?'close':'chevron',17)}</button></div>
        <div id="ayn-card-theme-picker" ${state.cardThemePickerOpen?'':'hidden'}>${state.cardThemePickerOpen?cardThemePicker():''}</div>
        ${card?`<div class="card panel ayn-qr-panel"><div class="ayn-qr-frame" id="ayn-virtual-card-qr" aria-label="Código QR de la tarjeta virtual"></div><div><strong>Comparte tu tarjeta</strong><p class="tiny">Este QR abre el pago por AYNQORA ID.</p><a class="text-link" href="${e(shareUrl)}">Ver enlace de cobro ${icon('arrow',16)}</a></div></div>`:state.cardThemePickerOpen?'':'<p class="tiny ayn-card-hint">Vista previa</p>'}
      </div>
    </section>`;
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
        <form id="card-payment-form"><div class="field"><label for="card-pay-amount">Monto en XLM de Testnet</label><input type="text" id="card-pay-amount" name="amount" value="${e(state.cardPayAmount)}" required inputmode="decimal" enterkeyhint="done" placeholder="Ej. 5.00" autocomplete="off" /></div>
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
        <form id="address-form"><div class="field"><label for="wallet-address">Clave p&uacute;blica Stellar (G...)</label><input id="wallet-address" name="address" value="${e(state.account)}" maxlength="56" spellcheck="false" autocapitalize="none" autocorrect="off" autocomplete="off" placeholder="Ej. G..." required /><small>Introduce exclusivamente una direcci&oacute;n p&uacute;blica. Nunca escribas tu clave secreta (S...) ni frase de recuperaci&oacute;n.</small></div><div class="form-buttons"><button class="btn btn-primary" type="submit">${icon('wallet',17)} Consultar billetera</button><button class="btn btn-outline" type="button" data-action="wallet-connect">Conectar billetera</button></div></form>
        ${state.account?`<div style="margin-top:22px;display:grid;gap:11px"><div class="address-box">${e(state.account)}</div><div class="form-buttons" style="margin-top:0"><button class="btn btn-soft btn-small" data-action="copy" data-copy="${e(state.account)}">${icon('copy',15)} Copiar direcci&oacute;n</button><a class="btn btn-outline btn-small" href="${explorerAccount(state.account)}" target="_blank" rel="noopener noreferrer">${icon('external',15)} Ver en Explorer</a><button class="btn btn-ghost btn-small" data-action="forget">Desvincular</button></div></div>`:''}
        ${state.error?`<div class="notice error" role="alert" style="margin-top:20px">${icon('info',17)} ${e(state.error)}</div>`:''}
      </div>
      <div class="card panel wallet-assets"><div class="card-head"><h3>Activos disponibles</h3><span class="tag">Testnet</span></div>
        ${balances.length?`<div class="asset-grid">${balances.map(b=>`<div class="asset"><span>${e(b.code)}${b.issuer?` &middot; <span>${i18n('activo emitido',state.locale)}</span>`:''}</span><strong>${e(formatAmount(b.amount,2,7,state.locale))}</strong>${b.issuer?`<span title="${e(b.issuer)}">Emisor: ${e(shorten(b.issuer,5,5))}</span>`:'<span>Activo nativo de Stellar</span>'}</div>`).join('')}</div>`:empty('Vincula una cuenta activa para mostrar saldos consultados en vivo.','Sin balances consultados')}
        <div class="notice" style="margin-top:15px">${icon('shield',20)} La clave p&uacute;blica permite ver informaci&oacute;n de la cuenta, pero nunca autoriza por s&iacute; sola a mover sus fondos.</div>
      </div>
    </div>
    ${usdcPanel()}
    ${ownershipPanel()}
    ${fundingPanel()}
    <section class="mainnet-section card panel">
      <div class="card-head"><div><h3 role="heading" aria-level="2">Consultar cuenta de la red pública</h3></div><span class="tag gold">Solo lectura</span></div>
      
      <form id="mainnet-lookup-form" class="mainnet-lookup"><label class="sr-only" for="mainnet-address">Dirección pública Mainnet</label><input id="mainnet-address" name="address" value="${e(state.publicLookup)}" maxlength="56" spellcheck="false" autocapitalize="none" autocorrect="off" autocomplete="off" placeholder="Dirección Stellar G..." required /><button class="btn btn-outline" type="submit" ${state.publicLoading?'disabled':''}>${state.publicLoading?'<span class="loader"></span>':icon('search',16)} Consultar Mainnet</button></form>
      ${state.publicError?`<p class="mainnet-error" role="alert">${e(state.publicError)}</p>`:''}
      ${state.publicSnapshot?`<div class="mainnet-result"><div class="address-box">${e(state.publicSnapshot.address)}</div><div class="asset-grid">${state.publicSnapshot.balances.map(b=>`<div class="asset"><span>${e(b.code)}</span><strong>${e(formatAmount(b.amount,2,7,state.locale))}</strong></div>`).join('')}</div><a class="text-link" href="https://stellar.expert/explorer/public/account/${e(state.publicSnapshot.address)}" target="_blank" rel="noopener noreferrer">Ver cuenta en Stellar Expert ${icon('external',14)}</a></div>`:''}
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
  <section class="card business-onboarding" id="merchant-identity" tabindex="-1"><div class="business-mark">${icon('store',32)}</div><h2>AYNQORA Business</h2><p>Organiza tus cobros, ventas y comprobantes en un perfil exclusivamente comercial.</p>
  ${state.businessLoadError?`<div class="notice error" role="alert">${e(state.businessLoadError)}</div><button type="button" class="btn btn-outline" data-action="business-refresh" ${state.businessRefreshBusy?'disabled':''}>Actualizar datos</button>`:!state.businessLoaded||state.dataLoading?`<p class="tiny"><span class="loader"></span> Consultando...</p>`:state.businessProfileOpen?businessProfileForm(true):`<button type="button" class="btn btn-primary" data-action="business-profile">${icon('store',18)} CONFIGURA TU NEGOCIO</button>`}
  </section>`;
}

function businessPage(){
  if(!state.businessLoaded||!isBusinessConfigured(state.business))return businessSetup();
  const name=state.business?.business_name||'';
  const now=Date.now(),locale=localeTag(state.locale);
  const periodRows=businessRows(state.businessRequests,{period:state.businessPeriod,now});
  const rows=businessRows(state.businessRequests,{period:state.businessPeriod,status:state.businessStatus,query:state.businessQuery,now});
  const metrics=businessMetrics(periodRows,now),days=businessWeek(state.businessRequests,now);
  const max=days.reduce((m,d)=>d.total>m?d.total:m,0n);
  const address=state.business.wallet_address,verified=Boolean(state.business.verified_at),ready=isPublicKey(address)&&!state.dataLoading;
  const money=value=>formatUnits(value,locale);
  const number=value=>new Intl.NumberFormat(locale).format(value);
  const metric=(label,value,extra='')=>`<div class="business-metric ${extra}"><span>${label}</span><strong>${value}</strong></div>`;
  return `${pageHeader('AYNQORA BUSINESS','Mi comercio','',`<button type="button" class="btn btn-outline btn-small" data-action="business-refresh" ${state.businessRefreshBusy||state.isVerifying||state.requestBusy||state.dataLoading||state.businessBusy?'disabled':''}>${icon('refresh',16)} Actualizar datos</button>`)}
    
    ${state.error?`<div class="notice error" role="alert">${e(state.error)}</div>`:''}
    <section class="business-hero" id="merchant-identity" tabindex="-1">
      <div class="business-identity">
        <h2 translate="no">${e(name)}</h2>
        ${state.business.description?`<p class="tiny" translate="no">${e(state.business.description)}</p>`:''}
      </div>
      <button type="button" class="btn btn-outline btn-small" data-action="business-profile" aria-expanded="${state.businessProfileOpen}" aria-controls="business-profile-editor" ${state.dataLoading||state.businessBusy?'disabled':''}>${state.businessProfileOpen?'Cerrar perfil':'Editar perfil'}</button>
      ${state.businessProfileOpen?businessProfileForm(false):''}
    </section>

    <section class="card panel ownership-panel" aria-label="Propiedad de la billetera comercial">
      <div class="card-head"><div><h3 role="heading" aria-level="2">Propiedad de la billetera comercial</h3></div>${verified?'<span class="tag confirmed">Verificada</span>':'<span class="tag pending">Sin verificar</span>'}</div>
      <p class="tiny">Cuenta comercial Stellar Testnet: <code>${e(address)}</code>. Independiente de tu billetera personal.</p>
      ${state.demo?'<div class="notice">Inicia sesión para verificar una billetera real.</div>':verified?'<p class="tiny">La firma SEP-53 de esta dirección quedó registrada para este negocio.</p>':`
        <p class="tiny">Verifica la propiedad firmando únicamente un mensaje de aynqora.vercel.app en Testnet. No mueve fondos.</p>
        <div class="form-buttons"><button class="btn btn-primary" type="button" data-action="business-verify-ownership" ${state.businessVerifyBusy?'disabled':''}>${icon('shield',17)} ${state.businessVerifyBusy?'Esperando firma...':'Verificar propiedad'}</button></div>`}
      ${state.businessVerifyMessage?'<p class="funding-feedback" role="status">'+e(state.businessVerifyMessage)+'</p>':''}
      ${state.businessVerifyError?'<p class="funding-feedback funding-error" role="alert">'+e(state.businessVerifyError)+'</p>':''}
      ${!state.demo?'<div class="form-buttons"><button class="btn btn-outline btn-small" type="button" data-action="business-enable-usdc" '+(state.businessTrustBusy?'disabled':'')+'>'+icon('wallet',16)+' '+(state.businessTrustBusy?'Esperando firma...':'Habilitar USDC comercial')+'</button></div>':''}
      ${state.businessTrustMessage?'<p class="funding-feedback" role="status">'+e(state.businessTrustMessage)+'</p>':''}
      ${state.businessTrustError?'<p class="funding-feedback funding-error" role="alert">'+e(state.businessTrustError)+'</p>':''}
    </section>
    <div class="business-toolbar"><div><h3 role="heading" aria-level="2">Resumen de ventas</h3><p class="tiny">Solo solicitudes conciliadas. Los filtros de búsqueda y estado se aplican al historial.</p></div><div class="field business-period"><label for="business-period">Período</label><select id="business-period">${BUSINESS_PERIODS.map(key=>`<option value="${key}" ${state.businessPeriod===key?'selected':''}>${periodLabels[key]}</option>`).join('')}</select></div></div>
    <div class="business-metrics">
      ${metric('Ingresos confirmados',state.dataLoading?'—':money(metrics.total)+' XLM','business-metric-primary')}
      ${metric('Ventas confirmadas',state.dataLoading?'—':number(metrics.paid))}
      ${metric('Cobros pendientes',state.dataLoading?'—':number(metrics.pending))}
      ${metric('Ticket promedio',state.dataLoading?'—':money(metrics.average)+' XLM')}
    </div>
    <div class="business-workspace">
      <section class="card panel business-cashier" id="merchant-cashier" tabindex="-1">
        <h2>Nuevo cobro</h2>
        ${ready?`<div class="business-wallet"><span class="tag confirmed">Stellar Testnet</span><code>${e(shorten(address,9,8))}</code><button type="button" class="btn btn-soft btn-small" data-action="copy" data-copy="${e(address)}">Copiar dirección</button></div>`:`<div class="notice">${state.dataLoading?'Consultando...':'Vincula una cuenta Stellar antes de generar un cobro.'} </div>`}
        <form id="business-charge-form">
          <div class="field"><label for="business-amount">Monto en XLM de Testnet</label><div class="business-amount"><input id="business-amount" name="amount" value="${e(state.businessDraft.amount)}" inputmode="decimal" enterkeyhint="done" placeholder="0.00" maxlength="20" required autocomplete="off" ${!ready||state.requestBusy?'disabled':''}/><span>XLM</span></div></div>
          <div class="field"><label for="business-concept">Concepto (opcional)</label><input id="business-concept" name="concept" value="${e(state.businessDraft.concept)}" placeholder="Ej. Pago de pedido" maxlength="90" autocomplete="off" ${!ready||state.requestBusy?'disabled':''}/></div>
          <button type="submit" class="btn btn-primary full" ${!ready||state.requestBusy||state.businessRefreshBusy||state.isVerifying?'disabled':''}>${icon('request',18)} ${state.requestBusy?'Creando solicitud...':'Generar QR de cobro'}</button>
        </form>

        <form id="business-escrow-form" class="escrow-business-form">
          <h3>Cobro con garantía · USDC Testnet</h3>
          <p class="tiny">El cliente deposita USDC en una garantía. Solo se libera cuando confirma la entrega.</p>
          <div class="field"><label for="business-escrow-amount">Monto en USDC</label><input id="business-escrow-amount" name="amount" inputmode="decimal" placeholder="1.00" required maxlength="20" ${!ready||!verified||state.requestBusy?'disabled':''}/></div>
          <div class="field"><label for="business-escrow-concept">Concepto</label><input id="business-escrow-concept" name="concept" maxlength="90" placeholder="Ej. Pedido 001"/></div>
          <button type="submit" class="btn btn-primary full" ${!ready||!verified||state.requestBusy?'disabled':''}>${icon('shield',17)} Crear cobro con garantía</button>
          ${!verified?'<div class="notice warning">Verifica primero la billetera comercial en el panel superior.</div>':''}
        </form>
      </section>
      <section class="card panel business-chart"><div class="card-head"><div><h3 role="heading" aria-level="2">Ingresos de los últimos 7 días</h3></div><span class="tag gray">XLM</span></div>
        <div class="business-bars" role="group" aria-label="Ingresos de los últimos 7 días">${days.map(d=>{const label=new Intl.DateTimeFormat(locale,{weekday:'short',day:'numeric'}).format(d.date);const pct=max?Math.max(Number(d.total*100n/max),d.total>0n?2:0):0;return `<div class="business-bar-day" title="${e(label+': '+money(d.total)+' XLM')}"><span class="business-bar-value">${e(money(d.total))}</span><div class="business-bar-track"><div class="business-bar-fill" style="height:${pct}%"></div></div><span>${e(label)}</span></div>`;}).join('')}</div>
        <p class="tiny">${max?'Importes de solicitudes verificadas según su fecha de confirmación.':'Los ingresos aparecerán después de verificar un cobro.'}</p>
      </section>
    </div>
    <section class="card panel business-history" id="merchant-history" tabindex="-1"><div class="card-head"><div><h3 role="heading" aria-level="2">Historial de cobros</h3><p class="tiny">${state.demo?'Registros locales de este navegador.':'Hasta 200 solicitudes comerciales recientes.'}</p></div><button type="button" class="btn btn-outline btn-small" data-action="business-export" ${!rows.length||state.dataLoading?'disabled':''}>${icon('external',16)} Exportar CSV</button></div>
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
      <div class="modal-top"><div><h2>${e(formatAmount(r.amount,2,7,state.locale))} ${e(r.assetCode)}</h2></div><button class="icon-button" data-action="close-modal" aria-label="Cerrar detalle">${icon('close')}</button></div>
      ${showQr?`<div class="qr" id="request-qr" aria-label="Código QR de solicitud SEP-7"><p class="tiny" style="text-align:center">Preparando QR...</p></div>`:`<div class="notice ${status==='paid'?'confirmed':'warning'}" role="status">${icon(status==='paid'?'check':'info',20)} <strong>${status==='paid'?'Cobro confirmado.':'Este cobro ya no está disponible para pagar.'}</strong></div>`}
      <div class="details"><div><span>Concepto</span><strong ${r.concept?'translate="no"':''}>${e(r.concept||'Cobro')}</strong></div><div><span>Red</span><strong>Stellar Testnet</strong></div><div><span>Estado</span><strong>${commercial?businessLabels[status]:r.status==='paid'?'Verificado':'Pendiente de verificar'}</strong></div><div><span>Referencia</span><strong class="memo" translate="no">${e(r.memo)}</strong></div></div>
      ${state.businessAutoId===r.id&&businessStatus(r)==='pending'?'<p class="tiny" role="status">Comprobación automática durante 2 minutos mientras mantengas abierto este QR.</p>':''}
      ${r.hash?`<a class="text-link" style="margin-top:13px" href="${explorerTx(r.hash)}" target="_blank" rel="noopener noreferrer">Ver transacci&oacute;n confirmada ${icon('external',15)}</a>`:''}
      ${showQr?`<div class="form-buttons"><button class="btn btn-primary" data-action="share-qr" data-payload="${e(uri)}">${icon('send',16)} Compartir QR</button><button class="btn btn-outline" data-action="download-qr" data-qr-target="request-qr" data-qr-name="charge">${icon('external',16)} Descargar QR</button><button class="btn btn-soft" data-action="copy" data-copy="${e(uri)}">${icon('copy',16)} Copiar enlace</button><button class="btn btn-outline" data-action="verify" data-id="${e(r.id)}">${icon('refresh',16)} Verificar</button>${state.demo?'':`<button class="btn btn-outline" data-action="share" data-id="${e(r.id)}">${icon('send',16)} Compartir enlace</button>`}</div>`:status==='expired'?`<button type="button" class="btn btn-outline" data-action="verify" data-id="${e(r.id)}" ${state.isVerifying?'disabled':''}>${icon('refresh',16)} Verificar</button>`:'' }
      ${showQr?`<p class="tiny" style="margin-top:15px">${state.demo?'QR SEP-7 para Stellar Testnet. El estado verificado se conserva únicamente en este navegador.':'QR SEP-7 en Stellar Testnet. Comprueba la recepción con Verificar; el servidor valida la operación antes de confirmarla.'}</p>`:'' }
    </section></div>`;
}
function drawQr(selector='#request-qr',request=requestList().find(x=>x.id===state.activeRequest),size=205) {
  const r = request;
  const element=document.querySelector(selector);
  if (!r || !element) return;
  try {
    if (typeof window.QRCode !== 'function') {
      element.innerHTML='<p class="tiny" style="text-align:center">El generador QR no est&aacute; disponible sin conexi&oacute;n al proveedor. Puedes copiar el enlace SEP-7.</p>';
      return;
    }
    element.replaceChildren();
    new window.QRCode(element,{text:makePaymentUri({address:r.address,amount:r.amount,memo:r.memo,assetCode:r.assetCode,assetIssuer:r.assetIssuer}),width:size,height:size,colorDark:'#0b1f3e',colorLight:'#ffffff',correctLevel:window.QRCode.CorrectLevel?.M});
  } catch {
    element.innerHTML='<p class="tiny">El QR no pudo generarse. Copia el enlace SEP-7.</p>';
  }
}
// ---- public payment page (#/pay/<uuid>) ----
let publicClient;
let payWatcher=null;
function payClient() {
  publicClient??=createPublicClient(window.AYNQORA_CONFIG||{},window.supabase);
  return publicClient;
}
function stopPayWatcher() {payWatcher?.stop();payWatcher=null;}
function payPage() {
  if(!state.payId) {
    // A malformed #/pay/<id> may be a mistyped AYNQORA card id: also show the card page's own message.
    const hint=state.cardResolveError&&state.cardResolveId?.startsWith('AYN-')?`<div class="notice error" role="alert" style="margin-top:16px">${icon('info',18)} ${e(state.cardResolveError)}</div>`:'';
    return renderPayView({phase:'invalid'})+hint;
  }
  return renderPayView({...state.pay,locale:state.locale});
}
// Runs inside render(): must not call render() synchronously.
function syncPayRoute() {
  if(state.route!=='pay') {
    if(state.pay.id||payWatcher){stopPayWatcher();state.pay=freshPayState();}
    return;
  }
  // Same route with an invalid id (renders "invalid link"): nothing may keep polling for the previous request.
  if(!state.payId){if(state.pay.id||payWatcher){stopPayWatcher();state.pay=freshPayState();}return;}
  if(state.pay.id===state.payId) return;
  stopPayWatcher();
  state.pay={...freshPayState(),id:state.payId};
  if(!payClient()){state.pay.phase='unconfigured';return;}
  void loadPayRequest();
}
function startPayWatcher() {
  const p=state.pay;
  const request=p.request;
  const shouldWatch=p.phase==='ready'&&request&&!p.detected&&effectiveStatus(request)==='pending';
  if(!shouldWatch){stopPayWatcher();return;}
  if(payWatcher?.active) return;
  const id=p.id;
  const current=()=>state.route==='pay'&&state.pay.id===id;
  payWatcher=createPayWatcher({
    address:request.address,memo:request.memo,amount:request.amount,assetCode:request.assetCode,assetIssuer:request.assetIssuer,expiresAt:request.expiresAt,
    onDetected:found=>{if(!current())return;state.pay.detected=found;state.pay.watchError=false;render();void loadPayRequest({keep:true});},
    onExpired:()=>{if(!current())return;state.pay.watchError=false;render();},
    onError:err=>{if(!current())return;const failed=Boolean(err);if(failed!==state.pay.watchError){state.pay.watchError=failed;render();}},
  });
}
async function loadPayRequest({keep=false}={}) {
  const id=state.pay.id;
  try {
    const request=await loadPublicRequest(payClient(),id);
    if(state.pay.id!==id) return;
    state.pay.request=request;state.pay.phase=request?'ready':'notfound';
  } catch {
    if(state.pay.id!==id) return;
    if(keep&&state.pay.request) state.pay.error='No se pudo actualizar el estado de la solicitud.';
    else state.pay.phase='error';
  }
  startPayWatcher();
  render();
}
async function payWithWallet() {
  const p=state.pay;const request=p.request;
  if(!request||p.busy||effectiveStatus(request)!=='pending') return;
  const id=p.id;
  p.busy=true;p.error='';render();
  try {
    const source=await connectTestnetWalletWithSelector();
    const who=request.businessName||shorten(request.address);
    if(!confirm(i18n(`¿Pagar ${request.amount} ${request.assetCode} a ${who}? Confirmarás la firma en tu billetera Varial.`,state.locale))) return;
    const result=await sendTestnetPayment({
      source,destination:request.address,amount:request.amount,memo:request.memo,
      assetCode:request.assetCode,assetIssuer:request.assetIssuer,
    });
    if(state.pay.id!==id) return;
    stopPayWatcher();
    state.pay.detected={hash:result.hash};state.pay.watchError=false;
    notify('Pago enviado. Esperando la confirmación del comercio.');
    void loadPayRequest({keep:true});
  } catch(err) {
    if(state.pay.id===id) state.pay.error=err?.message||'No se pudo enviar el pago.';
  } finally {
    if(state.pay.id===id) state.pay.busy=false;
    render();
  }
}
// ---- escrow ("cobro con garantia"): merchant panel + public page (#/escrow/<uuid>) ----
const escrow=createEscrowController({
  database,getToken:currentAccessToken,render:()=>render(),notify:message=>notify(message),copy:value=>copy(value),
  tr:text=>i18n(text,state.locale),confirm:message=>confirm(i18n(message,state.locale)),newId:uniqueRequestId,
  getState:()=>({user:state.user,demo:state.demo,locale:state.locale,route:state.route,escrowId:state.escrowId,account:state.account,walletVerified:state.walletVerified}),
  publicClient:()=>payClient(),
  connectWallet:()=>connectTestnetWalletWithSelector(),
  signXdr:params=>signServerBuiltTransaction(params),
  enableUsdc:params=>enableUsdcTrustline(params),
  fetchSnapshot:address=>fetchAccountSnapshot(address),
  getStorage:()=>globalThis.sessionStorage,
  share:async data=>{if(typeof globalThis.navigator?.share!=='function')return false;try {await globalThis.navigator.share(data);return true;}catch(err){return err?.name==='AbortError';}},
  queryForm:()=>document.querySelector('#create-form'),
});
const escrowPage=()=>escrow.pageHtml();
async function shareRequestLink(id) {
  if(state.demo||!state.requests.some(r=>r.id===id)) {notify('Compartir enlaces de pago requiere una cuenta.');return;}
  const url=payLinkFor(id);
  if(typeof globalThis.navigator?.share==='function') {
    try {await globalThis.navigator.share({title:i18n('Solicitud de pago AYNQORA',state.locale),url});return;}
    catch(err) {if(err?.name==='AbortError') return;}
  }
  await copy(url);
}
// "Cobrar" point of sale. The in-progress charge is a real request; its state (waiting/paid) is read from it.
// A POS charge is shown on a screen waiting for a customer, so its request lives 30 minutes instead of 7 days.
const POS_CHARGE_TTL_MS=30*60*1000;
let lastPosPhase='entry',posPreviewTimer,posPreviewSeq=0;
const posAssetCode=()=>state.pos.assetKey.split(':')[0];
const posUnit=()=>state.pos.currency||posAssetCode();
const posBlocked=()=>!state.account?'wallet':needsVerifiedWallet()?'verify':'';
const posAmountValue=()=>cleanAmount(normalizeAmount(state.pos.amount));
const posCanGenerate=()=>!posBlocked()&&posAmountValue()!==null&&!state.pos.busy;
function posRequest() {
  const request=state.requests.find(x=>x.id===state.pos.requestId);
  return request&&request.address===state.account?request:null;
}
function posPhase() {
  const request=posRequest();
  return !request?'entry':request.status==='paid'?'paid':'waiting';
}
function posAssetChoices() {
  const choices=[{key:'XLM:',code:'XLM'}];
  const issuer=usdcIssuerOrEmpty();
  if(issuer)choices.push({key:`${USDC_CODE}:${issuer}`,code:USDC_CODE});
  return choices;
}
// Dated manual reference for CLP/CNY/KRW; '' for currencies that have none.
function referenceText(currency) {
  const ref=DATED_REFERENCES[currency];
  if(!ref)return '';
  const label=ref.source==='chile'?'Referencia fija del Banco Central de Chile:':'Referencia manual de bancos centrales (Frankfurter):';
  return `${tr(label)} 1 USD = ${ref.rate} ${currency} (${ref.date})`;
}
function posEquivalentText() {
  const {quote,message,currency}=state.pos;
  const equivalent=quote?tr(`Equivale a ≈ ${quote.amount} ${quote.asset}`):message?tr(message):'';
  return [equivalent,referenceText(currency)].filter(Boolean).join(' · ');
}
// "Equals 12 USD · quote from 14:32" while the QR waits, when the amount was typed in USD/BOB/CLP/CNY/KRW (Reflector).
function posOriginText() {
  const origin=state.pos.origin;
  if(!origin)return '';
  const equivalent=tr(`Equivale a ${origin.amount} ${origin.currency} · cotización de ${localizedTime(origin.quotedAtMs,state.locale)}`);
  return [equivalent,referenceText(origin.currency)].filter(Boolean).join(' · ');
}
function chargePage() {
  const pos=state.pos;
  const choices=posAssetChoices();
  return posEntry({
    quickUrl:workspaceUrl('charge'),requestsUrl:workspaceUrl('requests'),networkNotice:TESTNET_NOTICE,blocked:posBlocked(),inactive:Boolean(state.account)&&!state.snapshot&&!state.isLoading&&!state.dataLoading,
    amount:pos.amount,unitLabel:posUnit(),assetKey:choices.some(c=>c.key===pos.assetKey)?pos.assetKey:'XLM:',assetOptions:choices,
    currency:pos.currency,pricingDown:pricingDown(),pricingMessage:tr(state.pricingMessage),equivalent:posEquivalentText(),
    canGenerate:posCanGenerate(),busy:pos.busy,
  });
}
function posOverlay() {
  const request=state.route==='charge'?posRequest():null;
  if(!request)return '';
  const amountText=formatAmount(request.amount,2,7,state.locale);
  if(request.status==='paid') {
    return posPaid({amountText,assetCode:request.assetCode,explorerHref:request.hash?explorerTx(request.hash):'',hashLabel:request.hash?shorten(request.hash,8,6):''});
  }
  return posWaiting({
    amountText,assetCode:request.assetCode,memo:request.memo,requestId:request.id,checking:state.isVerifying===request.id,
    uri:makePaymentUri({address:request.address,amount:request.amount,memo:request.memo,assetCode:request.assetCode,assetIssuer:request.assetIssuer}),
    equivalent:posOriginText(),helpOpen:state.pos.helpOpen,hashDraft:state.pos.hashDraft,
  });
}
// Keypad presses update the display in place: a full render would drop the focus of keyboard users.
function syncPosControls() {
  const setText=(selector,text)=>{const node=document.querySelector(selector);if(node&&node.textContent!==text)node.textContent=text;};
  setText('#pos-amount',state.pos.amount||'0');
  setText('#pos-unit',posUnit());
  setText('[data-pos-unit-label]',posAssetCode());
  setText('#pos-equivalent',posEquivalentText());
  const generate=document.querySelector('[data-action="pos-generate"]');
  if(generate)generate.disabled=!posCanGenerate();
}
function pressPosKey(key) {
  if(posPhase()!=='entry'||state.pos.busy)return;
  state.pos={...state.pos,amount:applyKey(state.pos.amount,key,{maxDecimals:posDecimals(state.pos.currency)}),quote:null,message:''};
  syncPosControls();schedulePosPreview();
}
function markPosOracleDown(message) {
  state.pricingDownUntil=Date.now()+PRICING_DOWN_MS;state.pricingMessage=message;
  state.pos={...state.pos,currency:'',quote:null,message:''};
  render();notify(message);
  setTimeout(()=>{if(state.route==='charge'&&posPhase()==='entry'&&!pricingDown())render();},PRICING_DOWN_MS+50);
}
function schedulePosPreview() {
  clearTimeout(posPreviewTimer);
  const seq=++posPreviewSeq;
  const {currency}=state.pos;
  const amount=posAmountValue();
  if(!currency||!amount||pricingDown())return;
  posPreviewTimer=setTimeout(async()=>{
    try {
      const result=await pricing.quote({amount,currency,asset:posAssetCode()});
      if(seq!==posPreviewSeq)return;
      state.pos={...state.pos,quote:{amount:result.amount,asset:result.asset},message:''};
    } catch(err) {
      if(seq!==posPreviewSeq)return;
      if(ORACLE_FAILURE_CODES.includes(err?.code)){markPosOracleDown(err.message);return;}
      state.pos={...state.pos,quote:null,message:err?.message||'No se pudo calcular el equivalente.'};
    }
    syncPosControls();
  },350);
}
async function generatePosCharge() {
  const pos=state.pos;
  if(pos.busy||!canUseTools()||posPhase()!=='entry')return;
  const blocked=posBlocked();
  if(blocked) {notify(blocked==='wallet'?'Vincula una direccion publica antes de cobrar.':'Verifica la propiedad de tu billetera antes de cobrar.');return;}
  let amount=posAmountValue();
  if(!amount) {notify(exceedsMaxAmount(normalizeAmount(pos.amount))?REQUEST_AMOUNT_LIMIT_MESSAGE:'Ingresa un monto positivo con hasta siete decimales.');return;}
  const [assetCode,assetIssuer='']=pos.assetKey.split(':');
  try {assertSupportedAsset(assetCode,assetIssuer);} catch(err) {notify(err.message);return;}
  if(pos.currency&&pricingDown()) {notify(state.pricingMessage);return;}
  const address=state.account;
  const session=captureSession();
  state.pos={...pos,busy:true};render();
  try {
    let origin=null;
    if(pos.currency) {
      const quoted=await pricing.quote({amount,currency:pos.currency,asset:assetCode});
      origin={amount,currency:pos.currency,quotedAtMs:Number.isFinite(quoted.price?.timestamp)?quoted.price.timestamp*1000:Date.now()};
      amount=quoted.amount;
    }
    if(!session.isCurrent())return;
    const item=await session.store.createRequest(session.uid,{id:uniqueRequestId(),address,amount,assetCode,assetIssuer,concept:'',expiresAt:new Date(Date.now()+POS_CHARGE_TTL_MS).toISOString()});
    if(!session.isCurrent())return;
    if(state.account===address&&state.route==='charge')state.pos={...state.pos,requestId:item.id,origin,helpOpen:false,hashDraft:'',quote:null,message:''};
    state.requests=[item,...state.requests];
  } catch(err) {
    if(!session.isCurrent())return;
    if(ORACLE_FAILURE_CODES.includes(err?.code))markPosOracleDown(err.message);
    else notify(err?.message||'No se pudo crear la solicitud.');
  } finally {if(session.isCurrent()){state.pos={...state.pos,busy:false};render();}}
}
// Starts a new entry keeping the asset and currency the merchant had picked.
function resetPosEntry() {
  state.pos={...freshPos(),assetKey:state.pos.assetKey,currency:state.pos.currency};
  render();
}
// Leaving a QR that is still waiting cancels the request, so it can no longer be paid or watched.
async function cancelPosCharge() {
  const request=posRequest();
  const session=captureSession();
  resetPosEntry();
  if(!request||request.status!=='pending')return;
  state.requests=state.requests.filter(x=>x.id!==request.id);
  render();
  try {
    const removed=await session.store.deleteRequest(session.uid,request.id);
    if(!removed){
      const fresh=await session.store.getRequests(session.uid);
      if(session.isCurrent())state.requests=fresh;
    }
  } catch(err) {
    if(session.isCurrent())notify(errorMessage(err,'No se pudo cancelar el cobro.'));
  }
  if(session.isCurrent())render();
}
function posQrSize() {
  const width=Number(window.innerWidth)||360,height=Number(window.innerHeight)||640;
  return Math.max(180,Math.min(420,Math.floor(Math.min(width-96,height*0.44))));
}
function afterPosRender() {
  if(state.route!=='charge'){lastPosPhase='entry';return;}
  const phase=posPhase();
  if(phase==='waiting')drawQr('#pos-qr',posRequest(),posQrSize());
  if(phase!==lastPosPhase) {
    lastPosPhase=phase;
    (phase==='entry'?document.querySelector('.pos-key'):document.querySelector('#pos-overlay'))?.focus();
  }
}
function handlePosKeydown(event) {
  if(state.route!=='charge'||event.ctrlKey||event.metaKey||event.altKey||state.menu||state.activeRequest)return;
  const phase=posPhase();
  if(event.key==='Escape') {
    if(phase==='paid'){event.preventDefault();newPosCharge();}
    else if(phase==='waiting'){
      event.preventDefault();
      // An accidental Escape must not drop a QR the customer may be paying right now.
      if(confirm(tr('¿Cancelar este cobro? El código QR dejará de ser válido.')))void cancelPosCharge();
    }
    return;
  }
  if(phase!=='entry')return;
  const tag=event.target?.tagName;
  if(['INPUT','SELECT','TEXTAREA'].includes(tag)&&event.target.type!=='radio')return;
  const key=keyFromEvent(event);
  if(!key)return;
  if(key==='enter') {
    if(tag==='BUTTON'||tag==='A')return;
    event.preventDefault();void generatePosCharge();return;
  }
  event.preventDefault();pressPosKey(key);
}
function newPosCharge() {
  state.paymentReceived=null;
  resetPosEntry();
}
let lastRenderedRoute='';
function render({discardInput=false}={}) {
  state.route=route();
  // A finished or abandoned sale must not come back when the merchant returns to Cobrar later.
  if(lastRenderedRoute==='charge'&&state.route!=='charge') {
    clearTimeout(posPreviewTimer);posPreviewSeq++;
    state.pos=freshPos();
  }
  if (state.route!=='transactions') {activityFilter='all';activityQuery='';activityLimit=ACTIVITY_PAGE;}
  lastRenderedRoute=state.route;
  if(state.route!=='card')state.cardThemePickerOpen=false;
  syncPayRoute();
  escrow.syncRoute();
  refreshOnboardingView();
  if(state.businessAutoId&&(state.route!=='business'||state.activeRequest!==state.businessAutoId||!state.businessRequests.some(r=>r.id===state.businessAutoId&&businessStatus(r)==='pending')))stopBusinessWatch();
  const views={landing,terms:termsPage,overview,receive:receivePage,charge:chargePage,requests,send:sendPage,scan:scanPage,transactions,wallet:walletPage,business:businessPage,card:virtualCardPage,profile:profilePage,'pay-card':publicCardPaymentPage,'pay-wallet':publicWalletPaymentPage,
    login:()=>authPage('login'),register:()=>authPage('register'),forgot:()=>authPage('forgot'),reset:()=>authPage('reset'),
    'auth-loading':authLoading,pay:payPage,escrow:escrowPage};
  const currentPage=(views[state.route]||landing)();
  const typing=discardInput?null:snapshotActiveInput(document,app);

  const page=state.demo?currentPage.replaceAll('#/app/','#/explore/'):currentPage;
  const isPublic=state.route==='landing';
  const workspace=inWorkspace();
  const isAuth=['login','register','forgot','reset','auth-loading'].includes(state.route);
  const isPay=state.route==='pay'||state.route==='escrow';
  const previousMain=document.querySelector('.app-main');
  const scroll=previousMain?.dataset?.view===state.route?previousMain.scrollTop:0;
  const mainClass=isAuth?'auth-main':isPay?'pay-main':'app-main';
  const content=isPublic?page:`<main id="main-content" tabindex="-1" class="main ${mainClass}" data-view="${state.route}"><div class="container">${page}</div>${workspace?footer():''}</main>`;
  const overlay=isPublic||isAuth||isPay?'':modal()+posOverlay();
  app.innerHTML=header()+drawer()+workspaceNav()+content+(workspace?'':footer())+overlay;
  if(scroll)document.querySelector('.app-main').scrollTop=scroll;
  if(!discardInput){drafts.apply(document,app);restoreActiveInput(document,app,typing);syncAmountLabel();}
  syncOverlays();
  if (state.route==='pay' && state.pay.request) drawPayQr(document.querySelector('#pay-qr'),state.pay.request);
  if (state.activeRequest && !isAuth && !isPublic && !isPay) {drawQr();document.querySelector('#request-modal')?.focus();}
  if (state.menu) document.querySelector('.drawer .nav-link')?.focus();
  afterPosRender();
  if(state.paymentReceived?.fresh)state.paymentReceived={...state.paymentReceived,fresh:false};
  syncPaymentWatcher();
  drawVirtualCardQr();
  drawReceiveQr();
  if(state.route==='scan')drawSmartExample();
  applyLanguage(app,state.locale);
  announceRenderedAlerts();
  if(toastMessage)toastNode.textContent=i18n(toastMessage,state.locale);
}
async function loadGuestData() {
  if(!state.demo)return;
  const seq=++dataLoadSeq;
  state.dataLoading=true;render();
  try {
    const [address,requests,business,businessRequests]=await Promise.all([guestStore.getWallet(),guestStore.getRequests(null,'personal'),guestStore.getBusiness(),guestStore.getRequests(null,'business')]);
    if(!state.demo||seq!==dataLoadSeq)return;
    state.account=address;state.requests=requests;state.business=business;state.businessRequests=businessRequests;state.businessLoaded=true;state.businessLoadError='';state.snapshot=null;
    if(address)await refreshAccount(address);
  }catch(err){if(state.demo&&seq===dataLoadSeq){state.error=errorMessage(err,'No se pudo cargar el espacio público.');state.businessLoadError=state.error;}}
  finally{if(seq===dataLoadSeq){state.dataLoading=false;render();}}
}
async function synchronizeIdentity() {
  if (!auth.available) return;
  try {
    const user=await auth.getUser();
    const previousId=state.user?.id;
    assignUser(user);
    if (user && new URLSearchParams(globalThis.location?.search || '').has('auth')) {
      if (typeof globalThis.history?.replaceState === 'function') {
        globalThis.history.replaceState(null,'', `${location.pathname}${takeReturnHash()||'#/app/overview'}`);
      } else location.hash=takeReturnHash()||'#/app/overview';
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

async function currentAccessToken() {
  if (!auth.client?.auth?.getSession) throw new Error('Tu sesión no está disponible. Vuelve a iniciar sesión.');
  const { data, error }=await auth.client.auth.getSession();
  if(error || !data?.session?.access_token) throw new Error('Tu sesión expiró. Vuelve a iniciar sesión.');
  return data.session.access_token;
}

async function verifyBusinessOwnership() {
  if(state.businessVerifyBusy||state.demo||!state.user||state.route!=='business'||!isBusinessConfigured(state.business)||state.business.verified_at)return;
  const address=state.business.wallet_address,userId=state.user.id;
  state.businessVerifyBusy=true;state.businessVerifyError='';state.businessVerifyMessage='';render();
  try {
    const token=await currentAccessToken();
    const selected=await connectTestnetWalletWithSelector();
    if(selected!==address)throw new Error('Selecciona en tu extensión la cuenta comercial que muestra Business; no la cuenta personal ni la plataforma.');
    const api=getActiveWalletApi(),problem=signMessageProblem(api);
    if(problem)throw new Error(problem);
    await proveWalletOwnership({address,token,api,expectedDomain:globalThis.location?.host||''});
    if(state.user?.id!==userId||state.business?.wallet_address!==address||state.demo)return;
    const business=await database.getBusiness(userId);
    if(state.user?.id!==userId||state.business?.wallet_address!==address||state.demo)return;
    if(!business?.verified_at)throw new Error('La firma se recibió, pero el negocio aún no aparece verificado. Actualiza e inténtalo nuevamente.');
    state.business=business;
    state.businessVerifyMessage='Propiedad comercial verificada. Puedes crear cobros con garantía.';
    notify('Billetera comercial verificada.');
  }catch(err){
    if(state.user?.id===userId&&state.business?.wallet_address===address&&!state.demo)
      state.businessVerifyError=err?.message||'No se pudo verificar la billetera comercial.';
  }finally{state.businessVerifyBusy=false;render();}
}
async function enableBusinessUsdc() {
  if(state.businessTrustBusy||state.demo||!state.user||state.route!=='business'||!isBusinessConfigured(state.business))return;
  const address=state.business.wallet_address,userId=state.user.id;
  state.businessTrustBusy=true;state.businessTrustError='';state.businessTrustMessage='';render();
  try {
    const selected=await connectTestnetWalletWithSelector();
    if(selected!==address)throw new Error('Selecciona la dirección comercial antes de firmar la línea USDC.');
    const result=await enableUsdcTrustline({source:address});
    if(state.user?.id!==userId||state.business?.wallet_address!==address||state.demo)return;
    state.businessTrustMessage=result.alreadyEnabled?'USDC ya estaba habilitado.':'Línea USDC de Testnet habilitada en la billetera comercial.';
  }catch(err){
    if(state.user?.id===userId&&state.business?.wallet_address===address&&!state.demo)
      state.businessTrustError=err?.message||'No se pudo habilitar USDC comercial.';
  }finally{state.businessTrustBusy=false;render();}
}

async function verifyWalletOwnership() {
  if (state.ownershipBusy || state.demo || !state.user || !isPublicKey(state.account) || state.walletVerified) return;
  const address=state.account;
  const userId=state.user.id;
  state.ownershipBusy=true;state.ownershipMessage='';state.ownershipError='';render();
  try {
    const token=await currentAccessToken();
    // No wallet session in this tab: open the selector first, then refuse early if that wallet cannot sign messages.
    if(!getActiveWalletApi())await connectTestnetWalletWithSelector();
    const api=getActiveWalletApi();
    const problem=signMessageProblem(api);
    if(problem)throw new Error(problem);
    await proveWalletOwnership({address,token,api,expectedDomain:globalThis.location?.host||''});
    if(state.account!==address || state.user?.id!==userId) return;
    state.walletVerified=true;
    state.ownershipMessage='Propiedad verificada. Esta billetera ya puede recibir cobros.';
    notify(i18n('Propiedad de la billetera verificada.',state.locale));
  } catch(error) {
    if(state.account===address && state.user?.id===userId) {
      state.ownershipError=error?.message||'No se pudo verificar la billetera.';
    }
  } finally {state.ownershipBusy=false;render();}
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
    const result=await requestTestnetFunding(address,await currentAccessToken());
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
    const address=await connectTestnetWalletWithSelector();
    await linkWallet(address);
    notify(state.demo?'Billetera conectada en Testnet; dirección guardada en este navegador.':'Billetera conectada en Testnet; dirección guardada en tu cuenta.');
    await refreshAccount(address);
  } catch(err) {notify(errorMessage(err,'No se pudo conectar la billetera.'));}
}
async function enableUsdc() {
  if(state.trustlineBusy||!canUseTools()||!isPublicKey(state.account))return;
  const address=state.account;
  state.trustlineBusy=true;state.trustlineMessage='';state.trustlineError='';render();
  try {
    const result=await enableUsdcTrustline({source:address});
    if(state.account!==address)return;
    state.trustlineMessage=result.alreadyEnabled?'USDC ya estaba habilitado en esta cuenta.':'USDC habilitado. Ya puedes recibir y enviar USDC de Testnet.';
    await refreshAccount(address);
  } catch(err) {
    if(state.account===address)state.trustlineError=err?.message||'No se pudo habilitar USDC.';
  } finally {state.trustlineBusy=false;render();}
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
// Called by the payment watcher once a stream payment matched a pending request.
// Reuses the regular verification flow (Edge Function in authenticated mode).
async function confirmDetectedPayment(id,hash) {
  const r=state.requests.find(x=>x.id===id);
  if(!r || r.status!=='pending') return true;
  if(state.isVerifying) return false;
  const session=captureSession();
  state.isVerifying=id;render();
  try {
    await session.store.verifyRequest(id,hash);
    const fresh=await session.store.getRequests(session.uid);
    if(session.isCurrent())state.requests=fresh;
    return true;
  } finally {state.isVerifying='';render();}
}
function showReceivedPayment({request,hash}) {
  state.paymentReceived={id:request.id,amount:request.amount,assetCode:request.assetCode,hash,fresh:true};
  render();
}
const paymentWatcher=createPaymentWatcher({
  verify:confirmDetectedPayment,
  onConfirmed:showReceivedPayment,
  onError:(error,context)=>{if(context?.request)notify('No se pudo confirmar el pago automáticamente. Pulsa Verificar para reintentarlo.');},
  onExpire:()=>render(),
});
function syncPaymentWatcher() {
  const watching=WATCH_ROUTES.includes(state.route)&&canUseTools()&&state.account&&!state.dataLoading;
  if(!watching){paymentWatcher.stop();return;}
  paymentWatcher.sync(state.requests.filter(r=>r.address===state.account));
}
const isExpiredPending=r=>r.status==='pending'&&describeExpiry(r.expiresAt)?.expired===true;
function requestTag(r,paidLabel) {
  if(r.status==='paid')return `<span class="tag confirmed">${paidLabel}</span>`;
  if(isExpiredPending(r))return '<span class="tag expired">Vencida</span>';
  return '<span class="tag pending">Pendiente</span>';
}
function expiryLine(r) {
  if(r.status!=='pending')return '';
  const info=describeExpiry(r.expiresAt);
  if(!info)return '';
  return `<br><span class="expiry${info.expired?' is-expired':''}">${info.label}</span>`;
}
function paymentBanner() {
  const p=state.paymentReceived;
  if(!p)return '';
  return `<div class="payment-banner${p.fresh?' enter':''}" data-announce="${e(i18n(`Pago recibido: ${formatAmount(p.amount,2,7,state.locale)} ${p.assetCode}`,state.locale))}">
    <span class="payment-banner-icon" aria-hidden="true">${icon('check',24)}</span>
    <div class="payment-banner-body"><strong>Pago recibido</strong><span class="payment-banner-amount">${e(formatAmount(p.amount,2,7,state.locale))} ${e(p.assetCode)}</span><span class="payment-banner-hash">Transacción <a class="text-link" href="${e(explorerTx(p.hash))}" target="_blank" rel="noopener noreferrer">${e(shorten(p.hash,8,6))} ${icon('external',14)}</a></span></div>
    <button type="button" class="icon-button" data-action="dismiss-payment" aria-label="Cerrar aviso">${icon('close',18)}</button>
  </div>`;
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
  state.sendMemo=p.memo;state.sendAssetCode=p.assetCode;state.sendUri=makePaymentUri({address:p.destination,amount:p.amount,memo:p.memo,assetCode:p.assetCode,assetIssuer:p.assetIssuer});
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
const setPricingOptionsDisabled=disabled=>{
  for(const option of document.querySelectorAll?.('#request-currency option[value]:not([value=""])')||[]) option.disabled=disabled;
};
function showPriceNote(text,kind='') {
  const note=document.querySelector('#price-preview'),span=document.querySelector('#price-preview-text');
  if(!note||!span)return;
  span.textContent=text;note.hidden=!text;
  note.classList.toggle('warning',kind==='warning');note.classList.toggle('error',kind==='error');
}
function syncAmountLabel() {
  const label=document.querySelector('label[for="request-amount"]');
  const currency=document.querySelector('#request-currency')?.value;
  if(label)label.textContent=currency?`${tr('Monto en')} ${currency}`:tr('Monto');
  const input=document.querySelector('#request-amount');
  if(input)input.inputMode=WHOLE_AMOUNT_FIAT.includes(currency)?'numeric':'decimal';
}
function markPricingDown(message) {
  state.pricingDownUntil=Date.now()+PRICING_DOWN_MS;state.pricingMessage=message;
  const select=document.querySelector('#request-currency');
  if(select)select.value='';
  setPricingOptionsDisabled(true);syncAmountLabel();
  showPriceNote(tr(message),'warning');
  setTimeout(()=>{if(!pricingDown()){setPricingOptionsDisabled(false);if(document.querySelector('#request-currency')?.value==='')showPriceNote('');}},PRICING_DOWN_MS+50);
}
function handlePricingFailure(err) {
  if(ORACLE_FAILURE_CODES.includes(err?.code)){markPricingDown(err.message);notify(tr(err.message));return;}
  notify(tr(err?.message||'No se pudo calcular el equivalente.'));
}
let priceTimer,priceSeq=0;
async function refreshPricePreview() {
  const select=document.querySelector('#request-currency');
  if(!select)return;
  syncAmountLabel();
  const currency=select.value;
  const seq=++priceSeq;
  if(!currency){showPriceNote('');return;}
  const amount=cleanAmount(document.querySelector('#request-amount')?.value);
  if(!amount){showPriceNote([tr('Ingresa un monto para ver el equivalente.'),referenceText(currency)].filter(Boolean).join('\n'));return;}
  const asset=String(document.querySelector('#request-asset')?.value||'XLM:').split(':')[0];
  showPriceNote(tr('Consultando precio en Reflector...'));
  try {
    const q=await pricing.quote({amount,currency,asset});
    if(seq!==priceSeq)return;
    const age=q.price.ageSeconds;
    const lines=[
      `${tr('Equivale a')} ≈ ${q.amount} ${q.asset}`,
      `${tr('Precio del oráculo Reflector:')} 1 ${q.asset} = ${formatScaled(q.price.price,q.price.decimals,4)} USD · ${tr('antigüedad')} ${age<60?`${age} s`:`${Math.round(age/60)} min`}`,
    ];
    if(q.reference)lines.push(referenceText(q.currency));
    if(q.usdToBob)lines.push(`${tr('Referencia manual, no proviene del oráculo:')} 1 USD = ${q.usdToBob} BOB`);
    lines.push(tr('La solicitud se guardará por este monto en el activo.'));
    showPriceNote(lines.join('\n'));
  } catch(err) {
    if(seq!==priceSeq)return;
    if(ORACLE_FAILURE_CODES.includes(err?.code))markPricingDown(err.message);
    else showPriceNote(tr(err?.message||'No se pudo calcular el equivalente.'),'error');
  }
}
document.addEventListener('input',event=>{
  const target=event.target;
  clearInvalid(target);
  if(target?.id==='activity-search' && state.route==='transactions'){
    activityQuery=target.value;activityLimit=ACTIVITY_PAGE;
    const results=document.querySelector('#activity-results');
    results.innerHTML=txRows(activityLimit,activityFilter,activityQuery,{footer:true});
    applyLanguage(results,state.locale);
    announce(activitySummary(activityFilter,activityQuery));
    return;
  }
  if(target?.id==='smart-bob-amount'){smartInvalidate();state.smart.amount=target.value;document.querySelector('#smart-quote-result')?.remove?.();}
  if(target?.id==='pos-hash'){state.pos={...state.pos,hashDraft:target.value};return;}
  if(target?.id==='escrow-dispute-reason'){escrow.setDisputeReason(target.value);return;}
  drafts.record(target);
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
  if(target?.id==='request-amount'&&document.querySelector('#request-currency')?.value){clearTimeout(priceTimer);priceTimer=setTimeout(refreshPricePreview,300);}
});
document.addEventListener('change',event=>{
  if(event.target?.id==='workspace-select'){
    location.hash=workspaceUrl(event.target.value);
    return;
  }
  if(event.target?.id==='smart-mode'&&['sandbox','reference'].includes(event.target.value)){smartInvalidate();state.smart.mode=event.target.value;if(normalizeBob(state.smart.amount))void loadSmartQuote();else render();return;}
  if(event.target?.id==='avatar-sharing'){void changeAvatarSharing(event.target.checked);return;}
  if(event.target?.id==='business-category'){state.businessProfileDraft??=businessProfileDefaults();state.businessProfileDraft.category=event.target.value;return;}
  if(event.target?.id==='business-period'&&BUSINESS_PERIODS.includes(event.target.value)){state.businessPeriod=event.target.value;render();document.querySelector('#business-period')?.focus();return;}
  if(event.target?.id==='business-status'&&BUSINESS_STATUSES.includes(event.target.value)){state.businessStatus=event.target.value;render();document.querySelector('#business-status')?.focus();return;}
  if(event.target?.id==='profile-photo-input'&&event.target.files?.[0]){void changeAvatar(event.target.files[0]);return;}
  drafts.record(event.target);
  if (event.target?.id==='language-select') {
    state.locale=setLanguage(event.target.value);render();
  }
  if (event.target?.name==='kind'&&event.target.closest?.('#create-form')) escrow.setKind(event.target.value);
  if (event.target?.id==='request-currency'||event.target?.id==='request-asset') refreshPricePreview();
  if (event.target?.name==='pos-asset') {
    state.pos={...state.pos,assetKey:event.target.value,quote:null,message:''};
    syncPosControls();schedulePosPreview();
  }
  if (event.target?.name==='pos-currency') {
    const currency=event.target.value;
    state.pos={...state.pos,currency,amount:clampDecimals(state.pos.amount,posDecimals(currency)),quote:null,message:''};
    syncPosControls();schedulePosPreview();
  }
  if(event.target?.id==='qr-file'&&event.target.files?.length)event.target.form?.requestSubmit();
});
document.addEventListener('toggle',event=>{
  if(event.target?.id==='pos-help')state.pos={...state.pos,helpOpen:Boolean(event.target.open)};
},true);
document.addEventListener('click',async event => {
  const menuLink=event.target.closest('.drawer a');
  if(menuLink){
    const samePage=menuLink.hash===location.hash;
    refreshNavigation();
    if(samePage)document.querySelector('#menu-trigger')?.focus();
    return;
  }
  const button=event.target.closest('[data-action]');
  if (!button) return;
  const action=button.dataset.action;
  if (action==='preview-design' && state.route==='landing') {
    const theme=CARD_THEMES.find(item=>item.id===button.dataset.design);
    if(!theme||theme.id===galleryTheme)return;
    galleryTheme=theme.id;
    document.querySelector('.cover-link').innerHTML=galleryCards();
    document.querySelector('#gallery-name').textContent=i18n(theme.name,state.locale);
    for(const option of document.querySelectorAll('[data-design]')){
      option.setAttribute('aria-pressed',String(option===button));
    }
    return;
  }
  if (action==='toggle-amounts' && state.route==='overview') {
    amountsHidden=!amountsHidden;
    render();
    document.querySelector('#amount-visibility')?.focus?.({preventScroll:true});
    return;
  }
  if (action==='jump-quote' && state.route==='scan') {
    const panel=document.querySelector('#smart-panel');
    panel?.focus({preventScroll:true});
    panel?.scrollIntoView({block:'start'});
    return;
  }
  if (action==='more-activity' && state.route==='transactions') {
    const firstNew=activityLimit;
    activityLimit+=ACTIVITY_PAGE;render();
    const rows=document.querySelectorAll?.('#activity-results .transaction-row');
    const target=rows?.[firstNew];
    if(target){target.setAttribute('tabindex','-1');target.focus?.();}
    announce(activitySummary(activityFilter,activityQuery));
    return;
  }
  if (action==='filter-activity' && state.route==='transactions') {
    activityFilter=button.dataset.filter;activityLimit=ACTIVITY_PAGE;
    render();announce(activitySummary(activityFilter,activityQuery));
    document.querySelector('.ledger-filter [aria-pressed="true"]')?.focus?.({preventScroll:true});
    return;
  }
  if (action.startsWith('escrow-') && await escrow.handleClick(action,button)) return;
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
    try{const address=await connectTestnetWalletWithSelector();if(sameBusinessContext(ctx)){state.businessProfileDraft??=businessProfileDefaults();state.businessProfileDraft.walletAddress=address;}}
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
  if (action==='scroll-how') { document.querySelector('#como-funciona')?.scrollIntoView({behavior:globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches?'instant':'smooth'});return; }
  if (action==='close-modal' && event.target!==button && !event.target.closest('button')) return;
  if(action==='section-jump'){
    if(state.menu)refreshNavigation();
    const section=document.getElementById(button.getAttribute('aria-controls'));
    section?.focus({preventScroll:true});
    section?.scrollIntoView({block:'start'});
    return;
  }
  if(action==='toggle-menu'||action==='close-menu'){
    refreshNavigation(action==='toggle-menu'&&!state.menu);
    if(!state.menu)document.querySelector('#menu-trigger')?.focus();
    return;
  }
  if (['details','close-modal','forget'].includes(action)) {
    if (action==='details') {lastFocused=document.activeElement;const item=requestList().find(r=>r.id===button.dataset.id);if(item){state.activeRequest=item.id;if(state.route==='business'&&businessStatus(item)==='pending')startBusinessWatch(item.id);}}
    if (action==='close-modal') {state.activeRequest=null;}
    if (action==='forget') {const old=state.account;try{if(canUseTools()&&old)await activeStore().removeWallet(activeUserId(),old);state.account='';state.snapshot=null;state.error='';drafts.clear('address-form');resetOwnership();notify('Dirección desvinculada.');}catch(err){notify(errorMessage(err,'No se pudo desvincular.'));}}
    render();
    if (!state.menu && !state.activeRequest) (lastFocused?.isConnected?lastFocused:document.querySelector('#menu-trigger'))?.focus();
    return;
  }
  if (action==='start-camera'){try{await startCamera();}catch(err){await stopCamera();render();notify(errorMessage(err,'Cámara no disponible.'));}return;}
  if (action==='stop-camera'){await stopCamera();render();return;}
  if (action==='scroll-features') {document.querySelector('#funciones')?.scrollIntoView({behavior:globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches?'instant':'smooth'});return;}
  if (action==='copy') {await copy(button.dataset.copy||'');return;}
  if (action==='share-qr') {try{await sharePaymentLink(button.dataset.payload||'');}catch(err){notify(errorMessage(err,'No se pudo compartir.'));}return;}
  if (action==='download-qr') {try{await downloadPaymentQr(button.dataset.qrTarget,button.dataset.qrName||'payment');}catch(err){notify(errorMessage(err,'No se pudo descargar el QR.'));}return;}
  if (action==='refresh') {await refreshAccount();return;}
  if (action==='wallet-connect') {await connectWallet();return;}
  if (action==='business-verify-ownership') {await verifyBusinessOwnership();return;}
  if (action==='business-enable-usdc') {await enableBusinessUsdc();return;}
  if (action==='fund-testnet') {await fundTestnetAccount();return;}
  if (action==='enable-usdc') {await enableUsdc();return;}
  if (action==='verify-ownership') {await verifyWalletOwnership();return;}
  if (action==='issue-virtual-card') {await issueVirtualCard();return;}
  if (action==='toggle-card-themes' && state.route==='card') {
    state.cardThemePickerOpen=!state.cardThemePickerOpen;
    render();document.querySelector('#ayn-card-theme-trigger')?.focus();return;
  }
  if (action==='choose-card-theme') {if(state.route==='card'&&state.cardThemePickerOpen){
      await selectCardTheme(button.dataset.theme);
      document.querySelector('.ayn-theme-option[aria-pressed="true"]')?.focus?.({preventScroll:true});
    }
    return;
  }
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
  if (action==='pos-key') {pressPosKey(button.dataset.key);return;}
  if (action==='pos-clear') {pressPosKey('clear');return;}
  if (action==='pos-generate') {await generatePosCharge();return;}
  if (action==='pos-cancel') {await cancelPosCharge();return;}
  if (action==='pos-new') {newPosCharge();return;}
  if (action==='onboarding-dismiss') {updateOnboarding({dismissed:true,review:false});render();notify('Guía omitida. Puedes volver a abrirla desde Guía de inicio.');return;}
  if (action==='onboarding-open') {updateOnboarding({dismissed:false,review:true});render();showGuide();return;}
  if (action==='onboarding-close') {updateOnboarding({completed:true,review:false});render();return;}
  if (action==='dismiss-payment') {state.paymentReceived=null;render();return;}
  if (action==='share') {await shareRequestLink(button.dataset.id||'');return;}
  if (action==='pay-wallet') {await payWithWallet();return;}
  if (action==='pay-reload') {
    if(state.route!=='pay'||!state.pay.id||!payClient()) return;
    state.pay.error='';if(!state.pay.request)state.pay.phase='loading';render();
    await loadPayRequest({keep:true});return;
  }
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
    const source=state.account,userId=activeUserId(),destination=state.sendDestination,amount=state.sendAmount,memo=state.sendMemo,assetCode=state.sendAssetCode;
    if(!confirm(i18n(`Enviar ${state.sendAmount} ${state.sendAssetCode} de Testnet a ${state.sendDestination}? Debes confirmar la firma en tu billetera.`,state.locale)))return;
    state.sending=true;state.sendError='';state.sendConfirmed=null;render();
    try {
      const result=await sendTestnetPayment({source,destination,amount,memo,assetCode,assetIssuer:issuerFor(assetCode)},{onSubmission:pending=>{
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
  handlePosKeydown(event);
  if (event.key==='Escape') {if(state.activeRequest){state.activeRequest=null;render();if(!state.menu)(lastFocused?.isConnected?lastFocused:document.querySelector('#menu-trigger'))?.focus();}else if(state.menu){refreshNavigation();document.querySelector('#menu-trigger')?.focus();}}
  const posOverlayOpen=state.route==='charge'&&posPhase()!=='entry';
  if (event.key==='Tab' && (state.menu||state.activeRequest||posOverlayOpen)) {
    const container=document.querySelector(state.activeRequest?'.modal':state.menu?'.drawer':'.pos-fullscreen');
    if (!container) return;
    const focusables=[...container.querySelectorAll('a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),summary,[tabindex]:not([tabindex="-1"])')].filter(el=>el.getClientRects().length>0);
    if (!focusables.length) return;
    const first=focusables[0],last=focusables[focusables.length-1];
    if(event.shiftKey && document.activeElement===first){event.preventDefault();last.focus();}
    else if(!event.shiftKey && document.activeElement===last){event.preventDefault();first.focus();}
  }
});
document.addEventListener('submit',async event => {
  const form=event.target;
  const privateForms=['address-form','create-form','quick-receive-form','send-form','business-form','qr-import-form','smart-quote-form','mainnet-lookup-form','pos-hash-form','escrow-dispute-form','card-payment-form','wallet-payment-form','business-charge-form','business-escrow-form','business-filter-form','profile-name-form'];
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
        location.hash=takeReturnHash()||`#/app/${state.returnTo||'overview'}`;
        notify('Sesión iniciada.');
        if (state.account) void refreshAccount(state.account);
      } else if (form.id==='register-form') {
        const result=await auth.signUp(email,password);
        if (result.session) {
          const user=await auth.getUser();
          if (user) {assignUser(user);location.hash=takeReturnHash()||'#/app/overview';notify('Cuenta creada.');}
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
  if(form.id==='escrow-dispute-form') {await escrow.handleSubmit(form,data);return;}
  if(form.id==='pos-hash-form') {
    const hash=String(data.get('hash')||'').trim();
    if(!isTransactionHash(hash)) {notify('Hash de transacción inválido.');return;}
    if(posPhase()==='waiting')await checkRequest(state.pos.requestId,hash.toLowerCase());
    return;
  }
  if(form.id==='mainnet-lookup-form') {
    const addr=String(data.get('address')||'').trim().toUpperCase();
    drafts.clear('mainnet-lookup-form');state.publicLoading=true;state.publicLookup=addr;state.publicError='';state.publicSnapshot=null;render();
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
    if(!amount){flagInvalid(form,'amount','Introduce un importe mayor a cero.');return;}
    clearRecipient();state.sendCardId='';state.sendDestination=address;state.sendAmount=amount;state.sendMemo='';state.sendUri='';
    location.hash=state.user?'#/app/send':'#/explore/send';
    return;
  }
  if(form.id==='card-payment-form') {
    const card=state.resolvedCard;
    if(!card || card.public_id!==state.cardResolveId){notify('No se pudo verificar el destinatario.');return;}
    const amount=cleanAmount(data.get('amount'));
    if(!amount){flagInvalid(form,'amount','Indica un importe válido.');return;}
    state.sendDestination=card.wallet_address;state.sendCardId=card.public_id;state.sendAmount=amount;state.sendMemo='';state.sendUri='';
    if(state.recipientCard?.public_id!==card.public_id)selectRecipient(card);
    location.hash=state.user?'#/app/send':'#/explore/send';
    return;
  }
  if(form.id==='address-form') {
    const addr=String(data.get('address')||'').trim().toUpperCase();
    if(!isPublicKey(addr)) {flagInvalid(form,'address','La direccion publica debe empezar con G y contener 56 caracteres.');return;}
    if(addr===state.business?.wallet_address){notify('La billetera del negocio debe ser distinta de la personal.');return;}
    try {await linkWallet(addr);drafts.clear('address-form');await refreshAccount(addr);}
    catch(err){notify(errorMessage(err,'No se pudo guardar la dirección.'));}
    return;
  }
  if(form.id==='business-escrow-form') {
    if(state.route!=='business'||state.requestBusy||!isBusinessConfigured(state.business))return;
    if(!state.business.verified_at){notify('Verifica la propiedad de tu billetera comercial antes de cobrar.');return;}
    const amount=cleanAmount(String(data.get('amount')||'').replace(',','.'));
    if(!amount){flagInvalid(form,'amount','Introduce un importe válido en USDC.');return;}
    state.requestBusy=true;render();
    try {
      const created=await escrow.create({address:state.business.wallet_address,amount,concept:String(data.get('concept')||'').trim(),verified:Boolean(state.business.verified_at)});
      if(created) {drafts.clear('business-escrow-form');location.hash='#/app/requests';}
    } finally {state.requestBusy=false;render();}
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
    if(commercial ? (!state.demo && !Boolean(state.business?.verified_at)) : needsVerifiedWallet()){notify(i18n('Verifica la propiedad de tu billetera antes de cobrar.',state.locale));return;}
    const amount=cleanAmount(commercial?String(data.get('amount')||'').replace(',','.'):data.get('amount'));
    if(!amount){flagInvalid(form,'amount','Introduce un importe válido con hasta siete decimales.');return;}
    const concept=truncate(String(data.get('concept')||'').trim(),90);
    state.requestBusy=true;render();
    try {
      const item=await ctx.store.createRequest(ctx.user,{id:uniqueRequestId(),address,amount,assetCode:'XLM',assetIssuer:'',concept,workspace:commercial?'business':'personal'});
      if(!sameBusinessContext(ctx))return;
      if(commercial)state.businessRequests.unshift(item);else state.requests.unshift(item);
      if(commercial){state.businessDraft={amount:'',concept:''};if(state.route==='business'){state.activeRequest=item.id;startBusinessWatch(item.id);}}
      else state.activeRequest=item.id;
      drafts.clear('quick-receive-form');notify('QR de cobro creado. Compártelo con el pagador.');
    }catch(err){if(sameBusinessContext(ctx))notify(errorMessage(err,'No se pudo crear el QR de cobro.'));}
    finally{if(sameBusinessContext(ctx)){state.requestBusy=false;render();}}
    return;
  }
  if(form.id==='create-form') {
    if(!isPublicKey(state.account)) {notify('Vincula una direccion publica antes de cobrar.');return;}
    if(needsVerifiedWallet()) {notify(i18n('Verifica la propiedad de tu billetera antes de cobrar.',state.locale));return;}
    if(data.get('kind')==='escrow') {
      if(await escrow.create({address:state.account,amount:data.get('amount'),concept:data.get('concept')})) {drafts.clear('create-form');render({discardInput:true});}
      return;
    }
    let amount=cleanAmount(data.get('amount'));
    if(!amount) {flagInvalid(form,'amount','Ingresa un monto positivo con hasta siete decimales.');return;}
    const [assetCode,assetIssuer='']=String(data.get('asset')||'XLM:').split(':');
    const currency=String(data.get('currency')||'');
    if(currency) {
      if(pricingDown()) {notify(tr(state.pricingMessage));return;}
      try {amount=(await pricing.quote({amount,currency,asset:assetCode})).amount;}
      catch(err) {handlePricingFailure(err);return;}
    }
    const concept=truncate(String(data.get('concept')||'').trim(),90);
    const id=uniqueRequestId();
    try {assertSupportedAsset(assetCode,assetIssuer);} catch(err) {notify(err.message);return;}
    try {
      const item=await activeStore().createRequest(activeUserId(),{id,address:state.account,amount,assetCode,assetIssuer,concept});
      state.requests.unshift(item);state.activeRequest=item.id;
      drafts.clear('create-form');render({discardInput:true});notify(state.demo?'Solicitud de Testnet guardada solo en este navegador.':'Solicitud guardada en tu cuenta de forma privada.');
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
      if(sameBusinessContext(ctx)){state.business=business;state.businessProfileDraft=null;state.businessProfileOpen=false;drafts.clear('business-form');notify(state.demo?'Información guardada en este navegador.':'Comercio guardado en tu cuenta.');}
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
    if(!isPublicKey(destination)){flagInvalid(form,'destination','La direccion publica debe empezar con G y contener 56 caracteres.');return;}
    if(!amount){flagInvalid(form,'amount','Ingresa un monto positivo con hasta siete decimales.');return;}
    try {
      const sendAssetCode=String(data.get('asset')||'XLM');
      const sendAssetIssuer=issuerFor(sendAssetCode);
      assertSupportedAsset(sendAssetCode,sendAssetIssuer);
      if(state.recipientCard?.wallet_address!==destination){clearRecipient();state.sendCardId='';}
      state.sendUri=makePaymentUri({address:destination,amount,memo,assetCode:sendAssetCode,assetIssuer:sendAssetIssuer});
      state.sendAssetCode=sendAssetCode;
      state.sendDestination=destination;state.sendAmount=amount;state.sendMemo=memo;state.sendConfirmed=null;
      drafts.clear('send-form');render();showReview();notify('Enlace de pago listo para revisar en tu billetera.');
    } catch(err){notify(errorMessage(err,'No se pudo preparar el pago.'));}
  }
});
window.addEventListener('pagehide',()=>paymentWatcher.stop());
function focusPrivacy(){
  const section=document.querySelector('#privacy');
  section?.focus({preventScroll:true});
  section?.scrollIntoView({block:'start'});
}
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
  drafts.clear();
  render({discardInput:true});
  if(state.demo&&!wasExplorar)void loadGuestData();
  if(!state.demo&&wasExplorar&&state.user){void loadUserData();void loadAvatar(state.user);}
  if(location.hash.startsWith('#/pay/'))void loadPublicCardLink();
  window.scrollTo(0,0);
  if(location.hash==='#/terms?privacy')focusPrivacy();
  if(state.route==='send' && state.sendUri)showReview();
  if(state.route==='overview' && location.hash.endsWith('?guide'))showGuide();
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
if(location.hash==='#/terms?privacy')focusPrivacy();
if(state.demo)void loadGuestData();
if(location.hash.startsWith('#/pay/'))void loadPublicCardLink();
if (auth.available) void synchronizeIdentity();
