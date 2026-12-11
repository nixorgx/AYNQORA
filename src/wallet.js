import { isPublicKey, cleanAmount, PASS_PHRASE, HORIZON_ROOT } from './utils.js';

const SDK_BROWSER_URL='https://esm.sh/@stellar/stellar-sdk@16.4.1?bundle';
const checkAddress=(sdk,address)=> sdk.StrKey?.isValidEd25519PublicKey ? sdk.StrKey.isValidEd25519PublicKey(address) : isPublicKey(address);

export async function connectTestnetWallet(api=globalThis.freighterApi) {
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
  const api=opts.api || globalThis.freighterApi;
  if(!api || typeof api.signTransaction!=='function') throw new Error('Se requiere una billetera Varial compatible para firmar.');
  const source=String(params.source||'');const destination=String(params.destination||'');
  const amount=cleanAmount(params.amount);const memo=String(params.memo||'').trim();
  if(!checkAddress(sdk,source)||!checkAddress(sdk,destination)) throw new Error('Una de las direcciones Stellar no es válida.');
  if(source===destination) throw new Error('No se permiten pagos a la misma cuenta.');
  if(!amount) throw new Error('El monto debe ser positivo y tener como máximo siete decimales.');
  if(new TextEncoder().encode(memo).length>28) throw new Error('El memo supera los 28 bytes permitidos.');
  const walletAddress=await connectTestnetWallet(api);
  if(walletAddress!==source) throw new Error('La cuenta de la billetera no coincide con el remitente seleccionado.');
  const Horizon=sdk.Horizon?.Server ? sdk.Horizon : {Server:sdk.Server};
  const server=opts.server || new Horizon.Server(HORIZON_ROOT);
  const account=await server.loadAccount(source);
  try {await server.loadAccount(destination);}catch(err){throw new Error('La cuenta de destino no está activa en Testnet. No se intentará crearla automáticamente.');}
  const fee=String(await server.fetchBaseFee());
  const code=params.assetCode||'XLM';
  const issuer=params.assetIssuer||'';
  if(!/^[A-Z0-9]{1,12}$/.test(code)) throw new Error('Activo no válido.');
  if(code!=='XLM'&&!checkAddress(sdk,issuer)) throw new Error('El emisor del activo no es válido.');
  const asset=code==='XLM'?sdk.Asset.native():new sdk.Asset(code,issuer);
  const balance=(account.balances||[]).find(b=>code==='XLM'?b.asset_type==='native':b.asset_code===code&&b.asset_issuer===issuer);
  if(!balance || Number(balance.balance)<Number(amount)) throw new Error('El saldo disponible es insuficiente.');

  const txBuilder=new sdk.TransactionBuilder(account,{fee,networkPassphrase:sdk.Networks.TESTNET})
    .addOperation(sdk.Operation.payment({destination,asset,amount}));
  if(memo)txBuilder.addMemo(sdk.Memo.text(memo));
  const unsigned=txBuilder.setTimeout(SIGN_TIMEOUT_SECONDS).build();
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
  if(Array.isArray(signed.signatures)&&!signed.signatures.length)throw new Error('La billetera no devolvió una firma válida.');
  const expiresAt=Number(unsigned.timeBounds?.maxTime||0);
  const pending={hash:unsignedHash,expiresAt:Number.isSafeInteger(expiresAt)&&expiresAt>0?expiresAt:0};
  if(pending.expiresAt&&Date.now()/1000>=pending.expiresAt)throw new Error(rejectionMessages.tx_too_late);
  opts.onSubmission?.(pending);
  let result;
  try{
    result=await server.submitTransaction(signed);
  }catch(error){
    const message=classifySubmissionError(error);
    if(message){const rejected=new Error(message);rejected.submissionRejected=true;throw rejected;}
    // The request may have reached Stellar even when its HTTP response was lost.
    return {hash:pending.hash,expiresAt:pending.expiresAt,confirmed:false,network:'testnet'};
  }
  if(result?.hash===unsignedHash&&result.successful===true)return {hash:result.hash,ledger:result.ledger||null,confirmed:true,network:'testnet'};
  if(result?.hash===unsignedHash&&result.successful===false){const rejected=new Error('Stellar registró la transacción como fallida.');rejected.submissionRejected=true;throw rejected;}
  return {hash:pending.hash,expiresAt:pending.expiresAt,confirmed:false,network:'testnet'};
}
