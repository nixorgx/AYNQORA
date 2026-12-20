import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {StrKey,Networks} from '@stellar/stellar-sdk';
import {PASS_PHRASE, HORIZON_ROOT} from '../src/utils.js';
import {account,connectPublicWallet,mainnetReceiveUri,readPublicAccount,renderPublic,PUBLIC_PASSPHRASE,PUBLIC_HORIZON,CIRCLE_USDC_ISSUER as issuer} from '../src/mainnet.js';
const id=StrKey.encodeEd25519PublicKey(Buffer.alloc(32,7));
const fake='GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5';
const api=net=>({requestAccess:async()=>({address:id}),getNetworkDetails:async()=>net});
test('public account and receive URI agree with Stellar SDK',()=>{
  assert.equal(PUBLIC_PASSPHRASE,Networks.PUBLIC);
  assert.notEqual(PASS_PHRASE,PUBLIC_PASSPHRASE);
  assert.notEqual(HORIZON_ROOT,PUBLIC_HORIZON);
  assert.equal(account(issuer),issuer);
  const uri=new URL(mainnetReceiveUri(id));
  assert.equal(uri.searchParams.get('destination'),id);
  assert.equal(uri.searchParams.get('network_passphrase'),Networks.PUBLIC);
  for(const bad of [id.slice(0,-1)+(id.endsWith('A')?'B':'A'),'S'+id.slice(1),'',id+' '])assert.throws(()=>mainnetReceiveUri(bad));
});
test('Mainnet connection fails closed for unknown or test wallet networks',async()=>{
  for(const net of [{},{networkPassphrase:Networks.TESTNET},{networkPassphrase:Networks.PUBLIC,unverified:true}]){
    await assert.rejects(connectPublicWallet(api(net)));
  }
  assert.equal(await connectPublicWallet(api({networkPassphrase:Networks.PUBLIC})),id);
});
test('ignore lookalike issuers, unrelated payments and failed operations',async()=>{
  const usd={asset_type:'credit_alphanum4',asset_code:'USDC',asset_issuer:issuer,balance:'1.2500000'};
  const op={...usd,transaction_successful:true,transaction_hash:'a'.repeat(64),type:'payment',to:id,from:issuer,amount:'1'};
  const s=await readPublicAccount(id,async(url,options)=>{
    assert.ok(url.startsWith(PUBLIC_HORIZON+'/accounts/'+id));
    assert.equal(options.redirect,'error');
    assert.equal(options.credentials,'omit');
    return {ok:true,json:async()=>url.endsWith(id)?{account_id:id,balances:[usd,{...usd,asset_issuer:fake}]}:
      {_embedded:{records:[op,{...op,to:issuer},{...op,transaction_successful:false},{...op,asset_issuer:fake}]}}};
  });
  assert.equal(s.payments.length,1);assert.equal(s.balances.length,1);
  assert.doesNotMatch(renderPublic({snapshot:s},'es'),/mainnet-receive-qr/);
  assert.doesNotMatch(renderPublic({snapshot:{...s,memoRequired:true},connected:true},'es'),/mainnet-receive-qr/);
});
test('Horizon must return the requested account',async()=>{
  await assert.rejects(readPublicAccount(id,async()=>({ok:true,json:async()=>({account_id:issuer})})));
});
test('no signing or sending path in public adapter',()=>{
  assert.doesNotMatch(readFileSync(new URL('../src/mainnet.js',import.meta.url),'utf8'),/signTransaction|submitTransaction|signMessage|localStorage|sessionStorage|setActiveWalletApi/);
});
