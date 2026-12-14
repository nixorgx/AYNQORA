import { isPublicKey, cleanAmount, amountToUnits, PASS_PHRASE, HORIZON_ROOT, USDC_CODE, getUsdcIssuer } from './utils.js';
import { getActiveWalletApi, setActiveWalletApi, openWalletSelector, KIT_UNAVAILABLE } from './wallet-kit.js';

const SDK_BROWSER_URL='https://esm.sh/@stellar/stellar-sdk@16.4.1?bundle';
const UNITS=10000000n,RESERVE_UNITS=UNITS/2n,MIN_CREATE_UNITS=UNITS;
const toUnits=v=>{const m=/^(\d+)(?:\.(\d{1,7}))?$/.exec(String(v??'').trim());return m?BigInt(m[1])*UNITS+BigInt((m[2]||'').padEnd(7,'0')):0n;};
const fromUnits=u=>{const t=u<0n?0n:u;const f=String(t%UNITS).padStart(7,'0').replace(/0+$/,'');return `${t/UNITS}${f?'.'+f:''}`;};
const OP_MESSAGES={
  op_underfunded:'El saldo es insuficiente para este envío. Recuerda que Stellar reserva una parte del saldo de XLM.',
  op_no_destination:'La cuenta de destino no existe en Testnet. Para crearla envía al menos 1 XLM.',
  op_no_trust:'La cuenta de destino no tiene línea de confianza con este activo, por lo que no puede recibirlo.',
  op_low_reserve:'El monto no cubre la reserva mínima de la cuenta: una cuenta nueva necesita al menos 1 XLM, y la tuya debe conservar su reserva.',
  op_already_exists:'La cuenta de destino ya existe. Actualiza e intenta de nuevo.'
};
const TX_MESSAGES={
  tx_bad_seq:'La secuencia de la cuenta cambió mientras firmabas. Intenta de nuevo.',
  tx_insufficient_fee:'La comisión de red es insuficiente en este momento. Intenta de nuevo.',
  tx_too_late:'La transacción expiró antes de enviarse. Intenta de nuevo.'
};
export function describeHorizonError(err) {
  const codes=err?.response?.data?.extras?.result_codes||err?.extras?.result_codes;
  if(codes){
    const op=(codes.operations||[]).find(c=>OP_MESSAGES[c]);
    if(op) return OP_MESSAGES[op];
    if(TX_MESSAGES[codes.transaction]) return TX_MESSAGES[codes.transaction];
    const list=[codes.transaction,...(codes.operations||[])].filter(Boolean).join(', ');
    if(list) return `La red rechazó la transacción (${list}).`;
  }
  return err?.message||'No se pudo enviar la transacción.';
}
// Si el SDK puede verificar firmas, al menos una debe ser válida para la clave del remitente.
function signedBySource(sdk,tx,source) {
  if(!Array.isArray(tx.signatures)) return true;
  if(!tx.signatures.length) return false;
  if(!sdk.Keypair?.fromPublicKey) return true;
  const keypair=sdk.Keypair.fromPublicKey(source);const hash=tx.hash();
  return tx.signatures.some(s=>{try {return keypair.verify(hash,s.signature());}catch{return false;}});
}
const isNotFound=err=>(err?.response?.status??err?.status)===404||err?.name==='NotFoundError';
const checkAddress=(sdk,address)=> sdk.StrKey?.isValidEd25519PublicKey ? sdk.StrKey.isValidEd25519PublicKey(address) : isPublicKey(address);

export async function connectTestnetWallet(api=getActiveWalletApi()) {
  if(!api || typeof api.isConnected!=='function') throw new Error('Instala y desbloquea Varial (antes Freighter).');
  const c=await api.isConnected();
  if(!c?.isConnected) throw new Error('La extensión Varial no está disponible.');
  const access=await api.requestAccess();
  if(access?.error) throw new Error(access.error.message||'Autorización rechazada.');
  if(!isPublicKey(access?.address)) throw new Error('La billetera devolvió una cuenta inválida.');
  const network=await (api.getNetworkDetails?.() || api.getNetwork?.() || Promise.reject(new Error('No se pudo comprobar la red de la billetera.')));
  if(network.error) throw new Error(network.error.message||'No se pudo comprobar la red.');
  const networkName=String(network.network||'').toUpperCase();
  // A reported passphrase is authoritative; never accept a conflicting network name.
  if(network.networkPassphrase ? network.networkPassphrase!==PASS_PHRASE : networkName!=='TESTNET')
    throw new Error('Cambia la billetera a Stellar Testnet antes de continuar.');
  return access.address;
}

// Abre el selector de billeteras (Varial, xBull, Albedo, LOBSTR, WalletConnect) y aplica las mismas
// comprobaciones de red y cuenta que connectTestnetWallet. Si el kit no carga, usa la extensión heredada.
export async function connectTestnetWalletWithSelector(opts={}) {
  let api=opts.api;
  if(!api){
    try {api=await openWalletSelector(opts);}
    catch(err){
      if(err?.code===KIT_UNAVAILABLE && globalThis.freighterApi) return connectTestnetWallet(globalThis.freighterApi);
      throw err;
    }
  }
  try {
    const address=await connectTestnetWallet(api);
    setActiveWalletApi(api);
    return address;
  } catch(err) {
    await api.disconnect?.();
    throw err;
  }
}


const SIGN_TIMEOUT_SECONDS=180;
const TX_HASH=/^[a-f0-9]{64}$/;
const rejectionMessages=Object.freeze({
  tx_bad_seq:'La secuencia de la cuenta cambió. Revisa tus movimientos antes de preparar otro pago.',
  tx_too_late:'La transacción venció antes de ser aceptada. Revisa tus movimientos antes de preparar otro pago.',
  tx_too_early:'La transacción aún no es válida.',
  tx_bad_auth:'Stellar rechazó la firma de la billetera.',
  tx_bad_auth_extra:'Stellar rechazó las firmas adicionales de la transacción.',
  tx_insufficient_fee:'La comisión de red es insuficiente. Prepara otra transferencia.',
  tx_insufficient_balance:'No hay saldo disponible suficiente después de descontar las reservas y la comisión.',
  tx_no_source_account:'La cuenta de origen no está activa en Testnet.',
  op_underfunded:'No hay saldo disponible suficiente después de descontar las reservas y la comisión.',
  op_no_destination:'La cuenta de destino no está activa en Testnet. No se intentará crearla automáticamente.',
  op_no_trust:'El destinatario no admite el activo seleccionado.',
  op_line_full:'El destinatario alcanzó el límite para este activo.',
  op_not_authorized:'La cuenta no está autorizada para operar con este activo.',
  op_bad_auth:'Stellar rechazó la firma de la billetera.'
});
export function classifySubmissionError(error) {
  const data=error?.response?.data||error?.response?.body||error?.data||error;
  const codes=data?.extras?.result_codes;
  const operations=Array.isArray(codes?.operations)?codes.operations:[];
  const code=[...operations,codes?.transaction].find(c=>typeof c==='string'&&Object.hasOwn(rejectionMessages,c));
  if(code)return rejectionMessages[code];
  if(error?.name==='AccountRequiresMemoError'||/requires (?:a |an )?memo|memo is required|memo required/i.test(String(error?.message||'')))return 'El destinatario exige un memo. Solicita el memo correcto antes de pagar.';
  return null;
}
export function classifySigningError(error) {
  const message=String(error?.message||error||'');
  if(/reject|declin|cancel|denied|dismiss/i.test(message))return 'La firma fue cancelada o rechazada en la billetera.';
  if(/network|mainnet|main net|testnet|test net|passphrase/i.test(message))return 'La billetera rechazó la red de la solicitud. Comprueba que siga en Stellar Testnet.';
  return 'La billetera no pudo completar la firma. Desbloquéala y comprueba su conexión.';
}
async function horizonRead(path,fetcher){
  const controller=new AbortController();
  const timer=setTimeout(()=>controller.abort(),8000);
  try{
    const response=await fetcher(HORIZON_ROOT+path,{signal:controller.signal,headers:{accept:'application/json'},cache:'no-store'});
    if(response.status===404)return {missing:true};
    if(!response.ok)return null;
    return await response.json();
  }catch{return null;}finally{clearTimeout(timer);}
}
// Read-only reconciliation. Never resubmit or build a replacement transaction here.
export async function checkTestnetSubmission(pending,fetcher=globalThis.fetch){
  const hash=String(pending?.hash||'').toLowerCase();
  if(!TX_HASH.test(hash))throw new Error('Hash de transacción inválido.');
  const path='/transactions/'+hash;
  const interpret=(tx)=>{
    if(tx?.hash===hash&&tx.successful===true)return {status:'confirmed',hash,ledger:tx.ledger||null};
    if(tx?.hash===hash&&tx.successful===false)return {status:'failed',hash};
    return null;
  };
  const first=await horizonRead(path,fetcher);
  const found=interpret(first);
  if(found)return found;
  // A 404 alone is not proof of failure. Require a Horizon-indexed ledger
  // beyond the original signed transaction's exact time bound, then recheck.
  const expiresAt=Number(pending.expiresAt);
  if(first?.missing&&Number.isSafeInteger(expiresAt)&&expiresAt>0&&Date.now()/1000>expiresAt){
    const page=await horizonRead('/ledgers?order=desc&limit=1',fetcher);
    const close=Date.parse(page?._embedded?.records?.[0]?.closed_at)/1000;
    if(Number.isFinite(close)&&close>expiresAt){
      const second=await horizonRead(path,fetcher);
      const later=interpret(second);
      if(later)return later;
      if(second?.missing)return {status:'expired',hash};
    }
  }
  return {status:'pending',hash};
}

export async function sendTestnetPayment(params,opts={}) {
  const sdk=opts.sdk || await import(SDK_BROWSER_URL);
  let api=opts.api || getActiveWalletApi();
  if(api && typeof api.signTransaction!=='function') throw new Error('Se requiere una billetera compatible para firmar.');
  const source=String(params.source||'');const destination=String(params.destination||'');
  const amount=cleanAmount(params.amount);const memo=String(params.memo||'').trim();
  if(!checkAddress(sdk,source)||!checkAddress(sdk,destination)) throw new Error('Una de las direcciones Stellar no es válida.');
  if(source===destination) throw new Error('No se permiten pagos a la misma cuenta.');
  if(!amount) throw new Error('El monto debe ser positivo y tener como máximo siete decimales.');
  if(new TextEncoder().encode(memo).length>28) throw new Error('El memo supera los 28 bytes permitidos.');
  if(!api){
    await connectTestnetWalletWithSelector();
    api=getActiveWalletApi();
  }
  const walletAddress=await connectTestnetWallet(api);
  if(walletAddress!==source) throw new Error('La cuenta de la billetera no coincide con el remitente seleccionado.');
  const Horizon=sdk.Horizon?.Server ? sdk.Horizon : {Server:sdk.Server};
  const server=opts.server || new Horizon.Server(HORIZON_ROOT);
  const account=await server.loadAccount(source);
  let destExists=true,destAccount=null;
  try {destAccount=await server.loadAccount(destination);}catch(err){if(!isNotFound(err)) throw new Error('No se pudo consultar la cuenta de destino. Intenta de nuevo.');destExists=false;}
  const fee=String(await server.fetchBaseFee());
  const code=params.assetCode||'XLM';
  const issuer=params.assetIssuer||'';
  if(!/^[A-Z0-9]{1,12}$/.test(code)) throw new Error('Activo no válido.');
  if(code!=='XLM'&&!checkAddress(sdk,issuer)) throw new Error('El emisor del activo no es válido.');
  const asset=code==='XLM'?sdk.Asset.native():new sdk.Asset(code,issuer);
  const balance=(account.balances||[]).find(b=>code==='XLM'?b.asset_type==='native':b.asset_code===code&&b.asset_issuer===issuer);
  const feeUnits=BigInt(fee);
  const nativeBalance=(account.balances||[]).find(b=>b.asset_type==='native');
  const available=toUnits(nativeBalance?.balance)-BigInt(2+Number(account.subentry_count||0))*RESERVE_UNITS-feeUnits;
  const units=amountToUnits(amount);
  if(code==='XLM'){
    if(units>available) throw new Error(`El saldo disponible es insuficiente. Puedes enviar hasta ${fromUnits(available)} XLM; el resto es la reserva mínima de la cuenta y la comisión de red.`);
  }else{
    if(available<0n) throw new Error('No tienes XLM libres suficientes para cubrir la comisión de red y la reserva de la cuenta.');
    if(!balance) throw new Error(`Tu cuenta no tiene una línea de confianza con ${code}. Habilítala en Billetera antes de enviar.`);
    if(toUnits(balance.balance)<units) throw new Error('El saldo disponible es insuficiente.');
  }
  if(destExists&&code!=='XLM'&&!hasTrustline(destAccount,code,issuer)) throw new Error(`La cuenta de destino no tiene una línea de confianza con ${code}, por lo que no puede recibirlo. Debe habilitarla en su billetera antes del pago.`);
  if(!destExists){
    if(code!=='XLM') throw new Error('La cuenta de destino no está activa en Testnet. Solo puede crearse enviando XLM.');
    if(units<MIN_CREATE_UNITS) throw new Error('La cuenta de destino no está activa. Para crearla debes enviar al menos 1 XLM.');
  }

  const txBuilder=new sdk.TransactionBuilder(account,{fee,networkPassphrase:sdk.Networks.TESTNET})
    .addOperation(destExists?sdk.Operation.payment({destination,asset,amount}):sdk.Operation.createAccount({destination,startingBalance:amount}));
  if(memo)txBuilder.addMemo(sdk.Memo.text(memo));
  const unsigned=txBuilder.setTimeout(SIGN_TIMEOUT_SECONDS).build();
  return signReviewedAndSubmit({sdk,api,server,unsigned,source,onSubmission:opts.onSubmission});
}

const hasTrustline=(account,code,issuer)=>(account?.balances||[]).some(b=>b.asset_code===code&&b.asset_issuer===issuer);

// Shared signing flow: the wallet signs exactly the reviewed transaction (hash must match). Horizon either
// confirms it ({confirmed:true}) or the outcome stays uncertain ({confirmed:false, hash, expiresAt}) so the
// caller can reconcile it later with checkTestnetSubmission without ever resubmitting.
async function signReviewedAndSubmit({sdk,api,server,unsigned,source,onSubmission}) {
  const unsignedHash=unsigned.hash().toString('hex');
  // Freighter/Varial versions differ in their handling of the network-name option.
  // Supply only the explicit passphrase so the wallet cannot fall back to Mainnet.
  let response;
  try{response=await api.signTransaction(unsigned.toXDR(),{networkPassphrase:PASS_PHRASE,address:source});}
  catch(error){throw new Error(classifySigningError(error));}
  if(response?.error)throw new Error(classifySigningError(response.error));
  const signedXdr=typeof response==='string'?response:response?.signedTxXdr;
  if(typeof signedXdr!=='string'||!signedXdr)throw new Error('La billetera no devolvió una firma válida.');
  if(response?.signerAddress&&response.signerAddress!==source)throw new Error('La cuenta de la billetera no coincide con el remitente seleccionado.');
  let signed;
  try{signed=sdk.TransactionBuilder.fromXDR(signedXdr,sdk.Networks.TESTNET);}
  catch{throw new Error('La billetera no devolvió una firma válida.');}
  if(signed.hash().toString('hex')!==unsignedHash)throw new Error('La billetera devolvió una transacción diferente a la revisada.');
  if(!signedBySource(sdk,signed,source))throw new Error('La firma no corresponde a la cuenta remitente.');
  const expiresAt=Number(unsigned.timeBounds?.maxTime||0);
  const pending={hash:unsignedHash,expiresAt:Number.isSafeInteger(expiresAt)&&expiresAt>0?expiresAt:0};
  if(pending.expiresAt&&Date.now()/1000>=pending.expiresAt)throw new Error(rejectionMessages.tx_too_late);
  onSubmission?.(pending);
  let result;
  try{
    result=await server.submitTransaction(signed);
  }catch(error){
    // A definitive Horizon rejection (result codes) is final; anything else may still have reached Stellar.
    const hasCodes=Boolean((error?.response?.data||error?.response?.body||error?.data||error)?.extras?.result_codes);
    const message=classifySubmissionError(error)||(hasCodes?describeHorizonError(error):null);
    if(message){const rejected=new Error(message);rejected.submissionRejected=true;throw rejected;}
    // The request may have reached Stellar even when its HTTP response was lost.
    return {hash:pending.hash,expiresAt:pending.expiresAt,confirmed:false,network:'testnet'};
  }
  if(result?.hash===unsignedHash&&result.successful===true)return {hash:result.hash,ledger:result.ledger||null,confirmed:true,network:'testnet'};
  if(result?.hash===unsignedHash&&result.successful===false){const rejected=new Error('Stellar registró la transacción como fallida.');rejected.submissionRejected=true;throw rejected;}
  return {hash:pending.hash,expiresAt:pending.expiresAt,confirmed:false,network:'testnet'};
}

// Creates the USDC trustline (changeTrust) signed in the connected wallet. Same guarantees as payments:
// Testnet only, wallet account == source, signed hash == reviewed hash.
export async function enableUsdcTrustline(params,opts={}) {
  const sdk=opts.sdk || await import(SDK_BROWSER_URL);
  const api=opts.api || getActiveWalletApi();
  if(!api || typeof api.signTransaction!=='function') throw new Error('Se requiere una billetera Varial compatible para firmar.');
  const source=String(params.source||'');
  if(!checkAddress(sdk,source)) throw new Error('La dirección Stellar no es válida.');
  const issuer=getUsdcIssuer(opts.config);
  const walletAddress=await connectTestnetWallet(api);
  if(walletAddress!==source) throw new Error('La cuenta de la billetera no coincide con la cuenta vinculada.');
  const Horizon=sdk.Horizon?.Server ? sdk.Horizon : {Server:sdk.Server};
  const server=opts.server || new Horizon.Server(HORIZON_ROOT);
  let account;
  try {account=await server.loadAccount(source);}
  catch(err){throw new Error(isNotFound(err)?'Tu cuenta no está activa en Testnet. Solicita XLM de prueba antes de habilitar USDC.':'No se pudo consultar tu cuenta. Intenta de nuevo.');}
  if(hasTrustline(account,USDC_CODE,issuer)) return {alreadyEnabled:true,network:'testnet'};
  const fee=String(await server.fetchBaseFee());
  const nativeBalance=(account.balances||[]).find(b=>b.asset_type==='native');
  const free=toUnits(nativeBalance?.balance)-BigInt(3+Number(account.subentry_count||0))*RESERVE_UNITS-BigInt(fee);
  if(free<0n) throw new Error('No tienes XLM libres suficientes: habilitar USDC añade una línea de confianza que reserva 0.5 XLM.');
  const unsigned=new sdk.TransactionBuilder(account,{fee,networkPassphrase:sdk.Networks.TESTNET})
    .addOperation(sdk.Operation.changeTrust({asset:new sdk.Asset(USDC_CODE,issuer)}))
    .setTimeout(60).build();
  const result=await signReviewedAndSubmit({sdk,api,server,unsigned,source});
  return {...result,alreadyEnabled:false};
}

const failWith=(code,message)=>Object.assign(new Error(message),{code});

// Signs a transaction that a SERVER built (escrow actions) with the connected wallet. Nothing is submitted here:
// the caller sends the signed XDR to the server. Same guarantees as signReviewedAndSubmit, plus the hash the
// server announced must match BEFORE the wallet is even asked, and again on what the wallet returns.
// Errors carry a `code`: xdr_mismatch | signer_mismatch | signature_rejected | no_wallet | bad_input.
export async function signServerBuiltTransaction({xdr,expectedHash,signer},opts={}) {
  if(typeof xdr!=='string'||!xdr||!/^[a-f0-9]{64}$/i.test(String(expectedHash||''))) throw failWith('bad_input','El servidor devolvió una transacción no válida. No la firmes.');
  const sdk=opts.sdk || await import(SDK_BROWSER_URL);
  let api=opts.api || getActiveWalletApi();
  if(api && typeof api.signTransaction!=='function') throw failWith('no_wallet','Se requiere una billetera compatible para firmar.');
  if(!checkAddress(sdk,String(signer||''))) throw failWith('bad_input','La cuenta que debe firmar no es válida.');
  if(!api){
    await connectTestnetWalletWithSelector();
    api=getActiveWalletApi();
  }
  const walletAddress=await connectTestnetWallet(api);
  if(walletAddress!==signer) throw failWith('signer_mismatch','La cuenta de la billetera no coincide con la cuenta que debe firmar esta operación.');
  const expected=String(expectedHash).toLowerCase();
  let unsigned;
  try {unsigned=sdk.TransactionBuilder.fromXDR(xdr,sdk.Networks.TESTNET);}
  catch {throw failWith('xdr_mismatch','El servidor devolvió una transacción no válida. No la firmes.');}
  if(unsigned.hash().toString('hex')!==expected) throw failWith('xdr_mismatch','La transacción recibida no coincide con la anunciada. No se firmó.');
  if(unsigned.source!==undefined && unsigned.source!==signer) throw failWith('xdr_mismatch','La transacción recibida pertenece a otra cuenta. No se firmó.');
  const response=await api.signTransaction(xdr,{networkPassphrase:PASS_PHRASE,address:signer});
  if(response?.error) throw failWith('signature_rejected',response.error.message||'La firma fue rechazada.');
  if(!response?.signedTxXdr) throw failWith('signature_rejected','La billetera no devolvió una firma válida.');
  let signed;
  try {signed=sdk.TransactionBuilder.fromXDR(response.signedTxXdr,sdk.Networks.TESTNET);}
  catch {throw failWith('xdr_mismatch','La billetera devolvió una transacción no válida.');}
  if(signed.hash().toString('hex')!==expected) throw failWith('xdr_mismatch','La billetera devolvió una transacción diferente a la revisada.');
  if(!signedBySource(sdk,signed,signer)) throw failWith('signer_mismatch','La firma no corresponde a la cuenta remitente.');
  return response.signedTxXdr;
}
