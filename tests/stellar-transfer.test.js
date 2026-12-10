import test from 'node:test';
import assert from 'node:assert/strict';
import { parseTestnetPaymentUri } from '../src/qr.js';
import {makePaymentUri,PASS_PHRASE} from '../src/utils.js';
import {sendTestnetPayment,connectTestnetWallet,describeHorizonError} from '../src/wallet.js';
import {fromRequestRow,createDataService} from '../src/data.js';
const A='G'+'A'.repeat(55),B='G'+'B'.repeat(55);
const api={isConnected:async()=>({isConnected:true}),requestAccess:async()=>({address:A}),getNetworkDetails:async()=>({network:'TESTNET',networkPassphrase:PASS_PHRASE}),signTransaction:async()=>({signedTxXdr:'signed'})};

test('SEP-7 QR parsing accepts Testnet and rejects wrong networks and mixed assets',()=>{
  const uri=makePaymentUri({address:B,amount:'0.1000000',memo:'ORDER001'});
  assert.deepEqual(parseTestnetPaymentUri(uri),{destination:B,amount:'0.1000000',memo:'ORDER001',assetCode:'XLM',assetIssuer:''});
  const wrong=new URL(uri);wrong.searchParams.set('network_passphrase','Public Global Stellar Network ; September 2015');
  assert.throws(()=>parseTestnetPaymentUri(wrong.toString()));
  assert.throws(()=>parseTestnetPaymentUri('https://evil.example/pay?'+uri));
  assert.throws(()=>parseTestnetPaymentUri(uri+'&destination='+B));
});

test('Varial wallet must be on Testnet',async()=>{
  assert.equal(await connectTestnetWallet(api),A);
  await assert.rejects(()=>connectTestnetWallet({...api,getNetworkDetails:async()=>({network:'PUBLIC',networkPassphrase:'Public'})}),/Testnet/);
});

test('send validates source, destination, amount before any network or signature',async()=>{
  const sdk={StrKey:{isValidEd25519PublicKey:a=>a===A||a===B}};
  await assert.rejects(()=>sendTestnetPayment({source:A,destination:A,amount:'1'}, {sdk,api}),/misma cuenta/);
  await assert.rejects(()=>sendTestnetPayment({source:A,destination:B,amount:'1.12345678'}, {sdk,api}),/monto/);
  await assert.rejects(()=>sendTestnetPayment({source:A,destination:B,amount:'1',memo:'🚀'.repeat(30)}, {sdk,api}),/28 bytes/);
});

test('signed transaction hash must match reviewed transaction and status must be confirmed',async()=>{
  let submits=0;
  const tx={hash:()=>Buffer.from('a'.repeat(64),'hex'),toXDR:()=> 'unsigned'};
  const signed={hash:()=>Buffer.from('b'.repeat(64),'hex')};
  function mk(){return {addOperation(){return this},addMemo(){return this},setTimeout(){return this},build(){return tx}};}
  const sdk={StrKey:{isValidEd25519PublicKey:()=>true},Horizon:{Server:class{}},Asset:{native:()=>({})},Networks:{TESTNET:'passphrase'},TransactionBuilder:Object.assign(mk,{fromXDR:()=>signed}),Operation:{payment:()=>({})},Memo:{text:()=>({})}};
  const server={loadAccount:async()=>({balances:[{asset_type:'native',balance:'50'}]}),fetchBaseFee:async()=>100,submitTransaction:async()=>{submits++;return {successful:true,hash:'a'.repeat(64)}}};
  await assert.rejects(()=>sendTestnetPayment({source:A,destination:B,amount:'2'},{sdk,api,server}),/diferente/);
  assert.equal(submits,0);
});

test('RLS client creates pending payment requests only and never accepts client-confirmed status',async()=>{
  const calls=[];
  const row={id:'one',wallet_address:A,amount:'7.0000000',asset_code:'XLM',asset_issuer:'',memo:'AQ1234567890123',concept:'Pedido',created_at:'2026-12-09',status:'pending'};
  const table={insert(x){calls.push(x);return {select(){return {async single(){return {data:row,error:null}}}}}}};
  const db=createDataService({client:{from:()=>table}});
  const result=await db.createRequest('account',{id:'e23e4567-e89b-12d3-a456-426614174000',address:A,amount:'7',assetCode:'XLM',concept:'Pedido'});
  assert.equal(result.status,'pending');
  assert.equal(calls[0].status,'pending');
  assert.ok(!('transaction_hash' in calls[0]));
  assert.equal(fromRequestRow(row).address,A);
});

function harness({balance='50',extraBalances=[],subentries=0,destExists=true,fee=100,submit,destError}={}){
  const ops=[];const sdkTx={hash:()=>Buffer.from('a'.repeat(64),'hex'),toXDR:()=>'unsigned'};
  function mk(){return {addOperation(o){ops.push(o);return this},addMemo(){return this},setTimeout(){return this},build(){return sdkTx}};}
  const sdk={StrKey:{isValidEd25519PublicKey:()=>true},Horizon:{Server:class{}},Asset:Object.assign(class{},{native:()=>({})}),Networks:{TESTNET:'passphrase'},TransactionBuilder:Object.assign(mk,{fromXDR:()=>sdkTx}),Operation:{payment:o=>({type:'payment',...o}),createAccount:o=>({type:'createAccount',...o})},Memo:{text:()=>({})}};
  const server={loadAccount:async a=>{
    if(a===A) return {balances:[{asset_type:'native',balance},...extraBalances],subentry_count:subentries};
    if(!destExists) throw destError||Object.assign(new Error('Not Found'),{response:{status:404}});
    return {balances:[]};
  },fetchBaseFee:async()=>fee,submitTransaction:submit||(async()=>({successful:true,hash:'a'.repeat(64)}))};
  return {ops,run:(amount,extra={})=>sendTestnetPayment({source:A,destination:B,amount,...extra},{sdk,api,server})};
}
const horizonErr=(transaction,operations)=>({message:'Request failed',response:{status:400,data:{extras:{result_codes:{transaction,operations}}}}});

test('available XLM excludes base reserve, subentries and fee using exact 7-decimal math',async()=>{
  const h=harness({balance:'10.0000000',subentries:2});
  await assert.rejects(()=>h.run('7.9999901'),/hasta 7\.99999 XLM/);
  assert.equal((await h.run('7.99999')).confirmed,true);
  assert.equal(h.ops[0].type,'payment');
});

test('exact available balance without reserve is accepted and one stroop more is rejected',async()=>{
  assert.equal((await harness({balance:'3.0000100'}).run('2')).confirmed,true);
  await assert.rejects(()=>harness({balance:'3.0000100'}).run('2.0000001'),/saldo disponible es insuficiente/);
  await assert.rejects(()=>harness({balance:'1'}).run('0.1'),/hasta 0 XLM/);
});

test('missing destination is created with createAccount when sending XLM >= 1',async()=>{
  const h=harness({destExists:false});
  assert.equal((await h.run('1')).confirmed,true);
  assert.equal(h.ops[0].type,'createAccount');
  assert.equal(h.ops[0].startingBalance,'1');
  assert.equal(h.ops[0].destination,B);
});

test('missing destination with less than 1 XLM or non-XLM asset is rejected before signing',async()=>{
  await assert.rejects(()=>harness({destExists:false}).run('0.9999999'),/al menos 1 XLM/);
  await assert.rejects(()=>harness({destExists:false,extraBalances:[{asset_code:'USD',asset_issuer:B,balance:'9'}]}).run('5',{assetCode:'USD',assetIssuer:B}),/Solo puede crearse enviando XLM/);
  await assert.rejects(()=>harness({destExists:false,destError:new Error('network down')}).run('5'),/No se pudo consultar la cuenta de destino/);
});

test('Horizon result codes are translated to clear Spanish messages',async()=>{
  const cases=[
    [horizonErr('tx_failed',['op_underfunded']),/saldo es insuficiente/],
    [horizonErr('tx_failed',['op_no_destination']),/destino no existe/],
    [horizonErr('tx_failed',['op_no_trust']),/línea de confianza/],
    [horizonErr('tx_failed',['op_low_reserve']),/reserva mínima/],
    [horizonErr('tx_bad_seq'),/secuencia/],
    [horizonErr('tx_insufficient_fee'),/comisión de red es insuficiente/],
    [horizonErr('tx_too_late'),/expiró/]
  ];
  for(const [err,re] of cases){
    assert.match(describeHorizonError(err),re);
    await assert.rejects(()=>harness({submit:async()=>{throw err}}).run('2'),re);
  }
  assert.match(describeHorizonError(horizonErr('tx_failed',['op_weird'])),/op_weird/);
  assert.equal(describeHorizonError(new Error('boom')),'boom');
  assert.match(describeHorizonError({}),/No se pudo enviar/);
});
