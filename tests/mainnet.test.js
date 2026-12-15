import test from 'node:test';
import assert from 'node:assert/strict';
import * as sdk from '@stellar/stellar-sdk';
import {PUBLIC_PASSPHRASE,PUBLIC_HORIZON,CIRCLE_USDC_ISSUER,mainnetReceiveUri,validatePublicPayment,connectPublicWallet,preparePublicPayment,signAndSubmitPublicPayment} from '../src/mainnet.js';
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
 submitTransaction:async tx=>({hash:tx.hash().toString('hex'),successful:true,ledger:100})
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
 const result=await signAndSubmitPublicPayment(plan,wallet,{onBroadcast:p=>{broadcast=p;}});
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
 await assert.rejects(signAndSubmitPublicPayment(plan,dishonest),/diferente/);
});
