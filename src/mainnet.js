import {isPublicKey,cleanAmount,amountToUnits} from './utils.js';
import {openWalletSelector} from './wallet-kit.js';
// Stellar Public Network remains separate from existing Testnet payment requests.
export const PUBLIC_PASSPHRASE='Public Global Stellar Network ; September 2015';
export const PUBLIC_HORIZON='https://horizon.stellar.org';
export const PUBLIC_EXPLORER='https://stellar.expert/explorer/public';
export const CIRCLE_USDC_ISSUER='GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN';
const SDK_URL='https://esm.sh/@stellar/stellar-sdk@16.4.1?bundle';
const UNITS=10000000n,TX_HASH=/^[a-f0-9]{64}$/i;
const reserve=a=>BigInt(Math.max(0,2+Number(a.subentry_count||0)+Number(a.num_sponsoring||0)-Number(a.num_sponsored||0)))*5000000n;
const toUnits=v=>{const m=/^(\d+)(?:\.(\d{1,7}))?$/.exec(String(v||''));return m?BigInt(m[1])*UNITS+BigInt((m[2]||'').padEnd(7,'0')):0n;};
const fmtUnits=v=>String(v/UNITS)+(v%UNITS?'.'+String(v%UNITS).padStart(7,'0').replace(/0+$/,''):'');
const balances=a=>Array.isArray(a?.balances)?a.balances:[];
const assetBalance=(a,c)=>balances(a).find(b=>c==='XLM'?b.asset_type==='native':b.asset_code==='USDC'&&b.asset_issuer===CIRCLE_USDC_ISSUER);
export function mainnetReceiveUri(address){
  if(!isPublicKey(address))throw new Error('Dirección Stellar inválida.');
  return 'web+stellar:pay?'+new URLSearchParams({destination:address,network_passphrase:PUBLIC_PASSPHRASE});
}
export function validatePublicPayment({source,destination,amount,asset='XLM',memo=''}) {
  source=String(source||'').trim();destination=String(destination||'').trim();
  if(!isPublicKey(source)||!isPublicKey(destination)||source===destination)throw new Error('Origen y destinatario deben ser cuentas Stellar distintas y válidas.');
  if(!['XLM','USDC'].includes(asset))throw new Error('Solo se admiten XLM y USDC de Circle.');
  amount=cleanAmount(amount);
  if(!amount||amountToUnits(amount)<=0n)throw new Error('El importe debe ser positivo y tener hasta siete decimales.');
  memo=String(memo||'').trim();
  if(new TextEncoder().encode(memo).length>28)throw new Error('El memo supera 28 bytes.');
  return {source,destination,amount,asset,memo};
}
async function json(path,fetcher=globalThis.fetch){
  const ctrl=new AbortController(),timer=setTimeout(()=>ctrl.abort(),10000);
  try{
    const r=await fetcher(PUBLIC_HORIZON+path,{headers:{Accept:'application/json'},signal:ctrl.signal,cache:'no-store'});
    if(r.status===404)throw new Error('La cuenta no está activa en Stellar Mainnet.');
    if(!r.ok)throw new Error('No se pudo consultar Mainnet ('+r.status+').');
    return await r.json();
  }finally{clearTimeout(timer);}
}
export async function readPublicAccount(address,fetcher=globalThis.fetch){
  if(!isPublicKey(address))throw new Error('Dirección Stellar inválida.');
  const key=encodeURIComponent(address);
  const [a,ops]=await Promise.all([json('/accounts/'+key,fetcher),json('/accounts/'+key+'/payments?order=desc&limit=20',fetcher)]);
  return {address,network:'public',balances:balances(a).filter(b=>b.asset_type==='native'||b.asset_code==='USDC'&&b.asset_issuer===CIRCLE_USDC_ISSUER)
    .map(b=>({code:b.asset_type==='native'?'XLM':'USDC',amount:b.balance})),
    operations:(ops?._embedded?.records||[]).filter(x=>x.type==='payment'&&(x.from===address||x.to===address))
      .slice(0,12).map(x=>({hash:x.transaction_hash,from:x.from,to:x.to,amount:x.amount,
        code:x.asset_type==='native'?'XLM':x.asset_code,issuer:x.asset_issuer||'',created:x.created_at})),
    updatedAt:Date.now()};
}
export async function connectPublicWallet({api,selector=openWalletSelector}={}){
  const active=api||await selector({passphrase:PUBLIC_PASSPHRASE});
  if(typeof active?.requestAccess!=='function'||typeof active?.getNetworkDetails!=='function')throw new Error('Billetera incompatible con Mainnet.');
  const access=await active.requestAccess();
  const address=String(access?.address||'');
  if(!isPublicKey(address))throw new Error('La billetera devolvió una dirección inválida.');
  const net=await active.getNetworkDetails();
  if(net?.error)throw new Error(net.error.message||'No se pudo comprobar la red.');
  const name=String(net?.network||'').toUpperCase();
  if((net?.networkPassphrase&&net.networkPassphrase!==PUBLIC_PASSPHRASE)||
    (!net?.networkPassphrase&&!['PUBLIC','MAINNET','PUBNET'].includes(name)))throw new Error('Selecciona Stellar Mainnet en tu billetera, no Testnet.');
  return {api:active,address,networkUnverified:Boolean(net.unverified)};
}
const requiredMemo=a=>Boolean(a?.data_attr?.['config.memo_required']);
const trustline=a=>balances(a).find(b=>b.asset_code==='USDC'&&b.asset_issuer===CIRCLE_USDC_ISSUER);
export async function preparePublicPayment(params,opts={}){
  const p=validatePublicPayment(params),sdk=opts.sdk||await import(SDK_URL);
  const Server=sdk.Horizon?.Server||sdk.Server,server=opts.server||new Server(PUBLIC_HORIZON);
  let source,destination;
  try {[source,destination]=await Promise.all([server.loadAccount(p.source),server.loadAccount(p.destination)]);}
  catch(err){throw new Error('La cuenta de origen o destino no está activa en Mainnet. No se crearán cuentas automáticamente.');}
  const fee=Number(await server.fetchBaseFee());
  if(!Number.isSafeInteger(fee)||fee<100||fee>100000)throw new Error('Comisión de red inesperada; revisa el estado de Stellar.');
  if(requiredMemo(destination)&&!p.memo)throw new Error('Este destinatario exige memo. Solicítalo antes de enviar fondos.');
  const xlm=assetBalance(source,'XLM');
  const free=toUnits(xlm?.balance)-reserve(source)-BigInt(fee)-toUnits(xlm?.selling_liabilities);
  if(free<0n)throw new Error('Necesitas XLM libres para la reserva mínima y la comisión.');
  const units=toUnits(p.amount);
  if(p.asset==='XLM'&&units>free)throw new Error('Saldo insuficiente. Disponible estimado: '+fmtUnits(free)+' XLM.');
  if(p.asset==='USDC'){
    const from=trustline(source),to=trustline(destination);
    if(!from||!to||from.is_authorized===false||to.is_authorized===false)
      throw new Error('Origen y destino requieren la línea de confianza oficial USDC de Circle.');
    if(units>toUnits(from.balance)-toUnits(from.selling_liabilities))throw new Error('Saldo USDC insuficiente.');
    if(units>toUnits(to.limit)-toUnits(to.balance)-toUnits(to.buying_liabilities))
      throw new Error('El destinatario no tiene capacidad suficiente para recibir USDC.');
  }
  const asset=p.asset==='XLM'?sdk.Asset.native():new sdk.Asset('USDC',CIRCLE_USDC_ISSUER);
  const builder=new sdk.TransactionBuilder(source,{fee:String(fee),networkPassphrase:PUBLIC_PASSPHRASE})
    .addOperation(sdk.Operation.payment({destination:p.destination,asset,amount:p.amount}));
  if(p.memo)builder.addMemo(sdk.Memo.text(p.memo));
  const unsigned=builder.setTimeout(180).build();
  return {params:p,sdk,server,unsigned,hash:unsigned.hash().toString('hex'),
    feeXlm:fmtUnits(BigInt(fee)),expiresAt:Number(unsigned.timeBounds?.maxTime||0)};
}
// Signing is only invoked by the explicit confirmation button. No seed phrases are collected.
export async function signAndSubmitPublicPayment(plan,api,{onBroadcast=()=>{}}={}){
  if(!plan?.unsigned||!TX_HASH.test(plan.hash)||!api?.signTransaction)throw new Error('Operación sin preparar o billetera desconectada.');
  if(Date.now()/1000>=plan.expiresAt)throw new Error('La operación caducó. Revisa los datos y vuelve a prepararla.');
  const connected=await connectPublicWallet({api});
  if(connected.address!==plan.params.source)throw new Error('La cuenta firmante ha cambiado. No se enviaron fondos.');
  const response=await api.signTransaction(plan.unsigned.toXDR(),{networkPassphrase:PUBLIC_PASSPHRASE,address:plan.params.source});
  if(response?.error)throw new Error('La billetera rechazó la firma.');
  if(response?.signerAddress&&response.signerAddress!==plan.params.source)throw new Error('El firmante no coincide con la cuenta remitente.');
  const xdr=typeof response==='string'?response:response?.signedTxXdr;
  if(typeof xdr!=='string'||!xdr)throw new Error('La billetera no devolvió una transacción firmada.');
  const sdk=plan.sdk;
  let signed;
  try{signed=sdk.TransactionBuilder.fromXDR(xdr,PUBLIC_PASSPHRASE);}
  catch{throw new Error('La firma no corresponde a Stellar Mainnet.');}
  if(signed.hash().toString('hex')!==plan.hash)throw new Error('La transacción firmada es diferente de la revisada.');
  if(!signed.signatures?.length)throw new Error('La billetera no añadió firmas.');
  const keypair=sdk.Keypair?.fromPublicKey?.(plan.params.source);
  if(keypair&&!signed.signatures.some(s=>{try{return keypair.verify(signed.hash(),s.signature());}catch{return false;}}))
    throw new Error('No se encontró la firma de la cuenta remitente.');
  if(Date.now()/1000>=plan.expiresAt)throw new Error('La operación expiró antes de su envío.');
  const pending={hash:plan.hash,network:'public',expiresAt:plan.expiresAt};
  onBroadcast(pending);
  let result;
  try{result=await plan.server.submitTransaction(signed);}
  catch(err){
    const codes=err?.response?.data?.extras?.result_codes||err?.extras?.result_codes;
    if(codes)throw new Error('Stellar rechazó el envío: '+String(codes.transaction||codes.operations?.[0]||'error de red')+'.');
    return {...pending,confirmed:false,uncertain:true};
  }
  if(result?.hash===plan.hash&&result.successful===true)return {...pending,confirmed:true,ledger:result.ledger||null};
  if(result?.hash===plan.hash&&result.successful===false)throw new Error('Stellar registró la transacción como fallida.');
  return {...pending,confirmed:false,uncertain:true};
}
export async function checkPublicSubmission(hash,fetcher=globalThis.fetch){
  if(!TX_HASH.test(String(hash||'')))throw new Error('Hash inválido.');
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),9000);
  try{
    const r=await fetcher(PUBLIC_HORIZON+'/transactions/'+hash,{signal:controller.signal,headers:{Accept:'application/json'}});
    if(r.status===404)return {hash,status:'pending'};
    if(!r.ok)throw new Error('No se pudo consultar la transacción.');
    const tx=await r.json();
    return {hash,status:tx.hash===hash&&tx.successful===true?'confirmed':tx.hash===hash&&tx.successful===false?'failed':'pending'};
  }finally{clearTimeout(timer);}
}
