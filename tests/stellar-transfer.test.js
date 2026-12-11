import test from 'node:test';
import assert from 'node:assert/strict';
import { parseTestnetPaymentUri } from '../src/qr.js';
import {makePaymentUri,PASS_PHRASE} from '../src/utils.js';
import {sendTestnetPayment,connectTestnetWallet,classifySubmissionError,classifySigningError,checkTestnetSubmission} from '../src/wallet.js';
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
  await assert.rejects(()=>connectTestnetWallet({...api,getNetworkDetails:async()=>({network:'TESTNET',networkPassphrase:'Public Global Stellar Network ; September 2015'})}),/Testnet/);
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


test('wallet signing receives the explicit Testnet passphrase and never a network-name fallback',async()=>{
  let requests=0,submits=0;
  const hash='a'.repeat(64);
  const tx={hash:()=>Buffer.from(hash,'hex'),toXDR:()=> 'unsigned'};
  const signed={hash:()=>Buffer.from(hash,'hex')};
  function mk(_account,opts){assert.equal(opts.networkPassphrase,PASS_PHRASE);return {addOperation(){return this},addMemo(){return this},setTimeout(){return this},build(){return tx}};}
  const sdk={StrKey:{isValidEd25519PublicKey:()=>true},Horizon:{Server:class{}},Asset:{native:()=>({})},Networks:{TESTNET:PASS_PHRASE},TransactionBuilder:Object.assign(mk,{fromXDR(xdr,passphrase){assert.equal(xdr,'signed');assert.equal(passphrase,PASS_PHRASE);return signed;}}),Operation:{payment:()=>({})},Memo:{text:()=>({})}};
  const wallet={...api,async signTransaction(xdr,options){requests++;assert.equal(xdr,'unsigned');assert.deepEqual(options,{networkPassphrase:PASS_PHRASE,address:A});return {signedTxXdr:'signed'};}};
  const server={loadAccount:async()=>({balances:[{asset_type:'native',balance:'10000'}]}),fetchBaseFee:async()=>100,submitTransaction:async tx=>{assert.equal(tx,signed);submits++;return {successful:true,hash,ledger:1}}};
  assert.deepEqual(await sendTestnetPayment({source:A,destination:B,amount:'10'},{sdk,api:wallet,server}),{hash,ledger:1,confirmed:true,network:'testnet'});
  assert.equal(requests,1);assert.equal(submits,1);
  await assert.rejects(()=>sendTestnetPayment({source:A,destination:B,amount:'10'},{sdk,api:{...wallet,getNetworkDetails:async()=>({network:'TESTNET',networkPassphrase:'Public Global Stellar Network ; September 2015'})},server}),/Testnet/);
  assert.equal(requests,1);assert.equal(submits,1);
});


test('wallet rejection and Horizon result codes are translated into bounded diagnostic messages',()=>{
  assert.match(classifySigningError({message:'The user rejected this request.'}),/cancelada o rechazada/);
  assert.match(classifySubmissionError({response:{data:{extras:{result_codes:{transaction:'tx_failed',operations:['op_underfunded']}}}}}),/saldo disponible/);
  assert.match(classifySubmissionError({name:'AccountRequiresMemoError'}),/memo/);
  assert.match(classifySubmissionError({extras:{result_codes:{transaction:'tx_too_late'}}}),/venció/);
  assert.equal(classifySubmissionError(new Error('network timeout')),null);
});
test('read-only reconciliation confirms only the exact expected successful hash',async()=>{
  const hash='a'.repeat(64),pending={hash,expiresAt:0};
  const good=async()=>({ok:true,status:200,json:async()=>({hash,successful:true,ledger:5})});
  assert.deepEqual(await checkTestnetSubmission(pending,good),{status:'confirmed',hash,ledger:5});
  assert.deepEqual(await checkTestnetSubmission(pending,async()=>({ok:false,status:404})),{status:'pending',hash});
  assert.deepEqual(await checkTestnetSubmission(pending,async()=>({ok:true,status:200,json:async()=>({hash:'b'.repeat(64),successful:true})})),{status:'pending',hash});
  assert.deepEqual(await checkTestnetSubmission(pending,async()=>({ok:true,status:200,json:async()=>({hash,successful:false})})),{status:'failed',hash});
});
test('uncertain submission returns a pending hash without retrying the transfer',async()=>{
  const hash='a'.repeat(64);let requests=0,submits=0,recorded=null;
  const tx={hash:()=>Buffer.from(hash,'hex'),toXDR:()=> 'unsigned'};
  const signed={hash:()=>Buffer.from(hash,'hex')};
  function mk(){return {addOperation(){return this},addMemo(){return this},setTimeout(seconds){assert.equal(seconds,180);return this},build(){return tx}};}
  const sdk={StrKey:{isValidEd25519PublicKey:()=>true},Horizon:{Server:class{}},Asset:{native:()=>({})},Networks:{TESTNET:PASS_PHRASE},TransactionBuilder:Object.assign(mk,{fromXDR:()=>signed}),Operation:{payment:()=>({})}};
  const wallet={...api,async signTransaction(){requests++;return {signedTxXdr:'signed'};}};
  const server={loadAccount:async()=>({balances:[{asset_type:'native',balance:'10000'}]}),fetchBaseFee:async()=>100,submitTransaction:async()=>{submits++;throw new Error('timeout')}};
  const result=await sendTestnetPayment({source:A,destination:B,amount:'10'},{sdk,api:wallet,server,onSubmission:p=>{recorded=p}});
  assert.deepEqual(recorded,{hash,expiresAt:0});
  assert.deepEqual(result,{hash,expiresAt:0,confirmed:false,network:'testnet'});
  assert.equal(requests,1);assert.equal(submits,1);
});
