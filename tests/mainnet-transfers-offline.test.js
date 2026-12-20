// Offline fixture from PR #3. Only ephemeral test keys and injected account records.
// Never shipped by scripts/build.mjs. No Horizon client, extension or broadcast transport.
import {cleanAmount,amountToUnits} from '../src/utils.js';
import {StrKey} from '@stellar/stellar-sdk';
// Stellar Public Network remains separate from existing Testnet payment requests.
const PUBLIC_PASSPHRASE='Public Global Stellar Network ; September 2015';
const PUBLIC_HORIZON='https://horizon.stellar.org';
const PUBLIC_EXPLORER='https://stellar.expert/explorer/public';
const CIRCLE_USDC_ISSUER='GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN';
const UNITS=10000000n,TX_HASH=/^[a-f0-9]{64}$/i;
const reserve=a=>BigInt(Math.max(0,2+Number(a.subentry_count||0)+Number(a.num_sponsoring||0)-Number(a.num_sponsored||0)))*5000000n;
const toUnits=v=>{const m=/^(\d+)(?:\.(\d{1,7}))?$/.exec(String(v||''));return m?BigInt(m[1])*UNITS+BigInt((m[2]||'').padEnd(7,'0')):0n;};
const fmtUnits=v=>String(v/UNITS)+(v%UNITS?'.'+String(v%UNITS).padStart(7,'0').replace(/0+$/,''):'');
const balances=a=>Array.isArray(a?.balances)?a.balances:[];
const assetBalance=(a,c)=>balances(a).find(b=>c==='XLM'?b.asset_type==='native':b.asset_code==='USDC'&&b.asset_issuer===CIRCLE_USDC_ISSUER);
function mainnetReceiveUri(address){
  if(!StrKey.isValidEd25519PublicKey(address))throw new Error('Dirección Stellar inválida.');
  return 'web+stellar:pay?'+new URLSearchParams({destination:address,network_passphrase:PUBLIC_PASSPHRASE});
}
function validatePublicPayment({source,destination,amount,asset='XLM',memo=''}) {
  source=String(source||'').trim();destination=String(destination||'').trim();
  if(!StrKey.isValidEd25519PublicKey(source)||!StrKey.isValidEd25519PublicKey(destination)||source===destination)throw new Error('Origen y destinatario deben ser cuentas Stellar distintas y válidas.');
  if(!['XLM','USDC'].includes(asset))throw new Error('Solo se admiten XLM y USDC de Circle.');
  amount=cleanAmount(amount);
  if(!amount||amountToUnits(amount)<=0n)throw new Error('El importe debe ser positivo y tener hasta siete decimales.');
  memo=String(memo||'').trim();
  if(new TextEncoder().encode(memo).length>28)throw new Error('El memo supera 28 bytes.');
  return {source,destination,amount,asset,memo};
}
async function connectPublicWallet({api}={}){
  const active=api;
  if(typeof active?.requestAccess!=='function'||typeof active?.getNetworkDetails!=='function')throw new Error('Billetera incompatible con Mainnet.');
  const access=await active.requestAccess();
  const address=String(access?.address||'');
  if(!StrKey.isValidEd25519PublicKey(address))throw new Error('La billetera devolvió una dirección inválida.');
  const net=await active.getNetworkDetails();
  if(net?.error)throw new Error(net.error.message||'No se pudo comprobar la red.');

  if(net?.unverified||net?.networkPassphrase!==PUBLIC_PASSPHRASE)throw new Error('Selecciona Stellar Mainnet en tu billetera, no Testnet.');
  return {api:active,address,networkUnverified:Boolean(net.unverified)};
}
const requiredMemo=a=>Boolean(a?.data_attr?.['config.memo_required']||a?.data?.['config.memo_required']);
const trustline=a=>balances(a).find(b=>b.asset_code==='USDC'&&b.asset_issuer===CIRCLE_USDC_ISSUER);
async function preparePublicPayment(params,opts={}){
  const p=validatePublicPayment(params),{sdk,server}=opts;
  if(!sdk||!server?.simulate)throw new Error('Solo simulación sin red.');
    let source,destination;
  try {[source,destination]=await Promise.all([server.loadAccount(p.source),server.loadAccount(p.destination)]);}
  catch(err){throw new Error('La cuenta de origen o destino no está activa en Mainnet. No se crearán cuentas automáticamente.');}
  if(source.accountId()!==p.source||destination.accountId()!==p.destination)throw new Error('Cuenta incoherente.');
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
    if(!from||!to||from.is_authorized!==true||to.is_authorized!==true)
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
async function simulatePublicPayment(plan,api,{onBroadcast=()=>{}}={}){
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
  if(!keypair||!signed.signatures.some(s=>{try{return keypair.verify(signed.hash(),s.signature());}catch{return false;}}))
    throw new Error('No se encontró la firma de la cuenta remitente.');
  if(Date.now()/1000>=plan.expiresAt)throw new Error('La operación expiró antes de su envío.');
  const pending={hash:plan.hash,network:'public',expiresAt:plan.expiresAt};
  onBroadcast(pending);
  let result;
  try{result=await plan.server.simulate(signed);}
  catch(err){
    const codes=err?.response?.data?.extras?.result_codes||err?.extras?.result_codes;
    if(codes)throw new Error('Stellar rechazó el envío: '+String(codes.transaction||codes.operations?.[0]||'error de red')+'.');
    return {...pending,confirmed:false,uncertain:true};
  }
  if(result?.hash===plan.hash&&result.successful===true)return {...pending,confirmed:true,ledger:result.ledger||null};
  if(result?.hash===plan.hash&&result.successful===false)throw new Error('Stellar registró la transacción como fallida.');
  return {...pending,confirmed:false,uncertain:true};
}

import test from 'node:test';
import assert from 'node:assert/strict';
import * as sdk from '@stellar/stellar-sdk';
const alice=sdk.Keypair.random(),bob=sdk.Keypair.random();
const source=alice.publicKey(),destination=bob.publicKey();
function record(key){
 const a=new sdk.Account(key,'100');
 a.balances=[{asset_type:'native',balance:'25.0000000',selling_liabilities:'0.0000000'},
  {asset_code:'USDC',asset_issuer:CIRCLE_USDC_ISSUER,balance:'10.0000000',limit:'1000',is_authorized:true,selling_liabilities:'0',buying_liabilities:'0'}];
 a.subentry_count=1;
 return a;
}
const wallet={
 requestAccess:async()=>({address:source}),
 getNetworkDetails:async()=>({network:'PUBLIC',networkPassphrase:PUBLIC_PASSPHRASE}),
 signTransaction:async xdr=>{
  const tx=sdk.TransactionBuilder.fromXDR(xdr,PUBLIC_PASSPHRASE);tx.sign(alice);
  return {signedTxXdr:tx.toXDR(),signerAddress:source};
 }
};
const server={
 loadAccount:async key=>record(key),
 fetchBaseFee:async()=>100,
 simulate:async tx=>({hash:tx.hash().toString('hex'),successful:true,ledger:100})
};
test('Stellar public network constants and QR are correct',()=>{
 assert.equal(PUBLIC_HORIZON,'https://horizon.stellar.org');
 assert.equal(PUBLIC_PASSPHRASE,sdk.Networks.PUBLIC);
 assert.match(mainnetReceiveUri(source),/Public\+Global\+Stellar\+Network/);
 assert.match(mainnetReceiveUri(source),new RegExp(source));
});
test('wallet connection rejects a wrong-network wallet',async()=>{
 await assert.rejects(connectPublicWallet({api:{...wallet,getNetworkDetails:async()=>({network:'TESTNET',networkPassphrase:sdk.Networks.TESTNET})}}),/Mainnet/);
 assert.equal((await connectPublicWallet({api:wallet})).address,source);
});
test('invalid amount, asset and memo cannot enter Mainnet',()=>{
 for(const change of [{destination:source},{amount:'0'},{asset:'FAKE'},{memo:'x'.repeat(29)}])
   assert.throws(()=>validatePublicPayment({source,destination,amount:'1',asset:'XLM',...change}));
});
test('public transaction is signed and its hash matches the reviewed transaction',async()=>{
 const plan=await preparePublicPayment({source,destination,amount:'1.2500000',asset:'XLM'},{sdk,server});
 let broadcast=null;
 const result=await simulatePublicPayment(plan,wallet,{onBroadcast:p=>{broadcast=p;}});
 assert.equal(result.confirmed,true);
 assert.equal(result.network,'public');
 assert.equal(broadcast.hash,result.hash);
 assert.equal(plan.unsigned.networkPassphrase,PUBLIC_PASSPHRASE);
});
test('memo-required destination fails closed and absent accounts are never created',async()=>{
 const memoServer={...server,loadAccount:async key=>{const a=record(key);if(key===destination)a.data_attr={'config.memo_required':'MQ=='};return a;}};
 await assert.rejects(preparePublicPayment({source,destination,amount:'1'},{sdk,server:memoServer}),/memo/i);
 const missing={...server,loadAccount:async()=>{throw Object.assign(new Error('Not found'),{status:404});}};
 await assert.rejects(preparePublicPayment({source,destination,amount:'1'},{sdk,server:missing}),/no está activa/);
});
test('USDC issuer matches Circle and both accounts require a trustline',async()=>{
 const plan=await preparePublicPayment({source,destination,amount:'2',asset:'USDC'},{sdk,server});
 assert.equal(plan.unsigned.operations[0].asset.issuer,CIRCLE_USDC_ISSUER);
 const missing={...server,loadAccount:async key=>{const a=record(key);if(key===destination)a.balances.pop();return a;}};
 await assert.rejects(preparePublicPayment({source,destination,amount:'2',asset:'USDC'},{sdk,server:missing}),/línea de confianza/);
});
test('insufficient XLM reserve prevents signing',async()=>{
 const low={...server,loadAccount:async key=>{const a=record(key);if(key===source)a.balances[0].balance='1.0000000';return a;}};
 await assert.rejects(preparePublicPayment({source,destination,amount:'1',asset:'XLM'},{sdk,server:low}),/XLM/);
});
test('wallet cannot swap the reviewed destination or amount during signing',async()=>{
 const plan=await preparePublicPayment({source,destination,amount:'2'},{sdk,server});
 const dishonest={...wallet,signTransaction:async xdr=>{
   const tx=sdk.TransactionBuilder.fromXDR(xdr,PUBLIC_PASSPHRASE);
   const attacker=new sdk.TransactionBuilder(record(source),{fee:'100',networkPassphrase:PUBLIC_PASSPHRASE})
     .addOperation(sdk.Operation.payment({destination,asset:sdk.Asset.native(),amount:'3'})).setTimeout(180).build();
   attacker.sign(alice);return {signedTxXdr:attacker.toXDR(),signerAddress:source};
 }};
 await assert.rejects(simulatePublicPayment(plan,dishonest),/diferente/);
});

test('fee cap, account substitution and unverified networks fail closed',async()=>{
 const input={source,destination,amount:'1'};
 await assert.rejects(preparePublicPayment(input,{sdk,server:{...server,fetchBaseFee:async()=>100001}}),/Comisión/);
 await assert.rejects(preparePublicPayment(input,{sdk,server:{...server,loadAccount:async()=>record(source)}}),/Cuenta/);
 await assert.rejects(connectPublicWallet({api:{...wallet,getNetworkDetails:async()=>({networkPassphrase:PUBLIC_PASSPHRASE,unverified:true})}}),/Mainnet/);
});
test('refuse another key even when the envelope hash is unchanged',async()=>{
 const plan=await preparePublicPayment({source,destination,amount:'1'},{sdk,server});
 const other={...wallet,signTransaction:async raw=>{
   const tx=sdk.TransactionBuilder.fromXDR(raw,PUBLIC_PASSPHRASE);
   tx.sign(bob);
   return {signedTxXdr:tx.toXDR(),signerAddress:source};
 }};
 await assert.rejects(simulatePublicPayment(plan,other),/firma/);
});
test('uncertain outcome preserves the reviewed public hash',async()=>{
 const plan=await preparePublicPayment({source,destination,amount:'1'},{sdk,server:{...server,simulate:async()=>{throw Error('offline');}}});
 const result=await simulatePublicPayment(plan,wallet);
 assert.equal(result.uncertain,true);
 assert.equal(result.hash,plan.hash);
 assert.equal(result.confirmed,false);
});
