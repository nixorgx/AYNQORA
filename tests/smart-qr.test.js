import test from 'node:test';
import assert from 'node:assert/strict';
import {parseMerchantQr,sampleMerchantQr,crc16,normalizeBob,requestSmartQuote} from '../src/smart-qr.js';
import {calculateQuote,createQuoteHandler} from '../api/smart-quote.js';
const tlv=(id,v)=>id+String(Array.from(v).length).padStart(2,'0')+v;
const make=({currency='068',amount='50.00',extra='',name='CAFÉ DEMO'}={})=>{
 const s='000201'+tlv('26',tlv('00','org.example.test'))+tlv('52','5812')+tlv('53',currency)+(amount===null?'':tlv('54',amount))+tlv('58','BO')+tlv('59',name)+tlv('60','LA PAZ')+extra+'6304';
 return s+crc16(s);
};
test('Smart QR identifies BOB and amount, validates checksum, and handles open amount and other currencies',()=>{
 const m=parseMerchantQr(sampleMerchantQr());assert.equal(m.currency,'BOB');assert.equal(m.amount,'50.00');assert.equal(m.merchant,'AYNQORA DEMO');
 assert.equal(parseMerchantQr(make()).merchant,'CAFÉ DEMO');
 assert.equal(parseMerchantQr(make({amount:null})).amount,null);
 assert.equal(parseMerchantQr(make({currency:'152'})).currency,'CLP');
 assert.equal(parseMerchantQr(make({currency:'410'})).currency,'KRW');
 assert.equal(parseMerchantQr(make({currency:'156'})).currency,'CNY');
 assert.equal(parseMerchantQr(make({extra:'550202'})).hasSurcharge,true);
 assert.equal(parseMerchantQr('https://example.invalid/qr'),null);
 assert.throws(()=>parseMerchantQr(sampleMerchantQr().replace('50.00','99.00')),/integridad/);
 assert.throws(()=>parseMerchantQr(make({extra:'5303068'})),/integridad/);
 assert.throws(()=>parseMerchantQr(make({amount:'0.00'})),/integridad/);
});
test('BOB amounts are exact, bounded and do not accept exponent or ambiguous decimal formats',()=>{
 for(const x of ['0','100000.01','1e2','-1','1.001','1,000.00','Infinity','001'])assert.equal(normalizeBob(x),null,x);
 assert.equal(normalizeBob('12,5'),'12.50');assert.equal(normalizeBob('100000'),'100000.00');
});
test('sandbox quotes are fixed and explicit; rounding protects both conversion directions',()=>{
 const base={amount:'50',direction:'pay',mode:'sandbox',now:1000};
 const q=calculateQuote(base);assert.equal(q.xlmAmount,'25.0000000');assert.equal(q.bobPerXlm,'2.00000000');assert.equal(q.settlementEnabled,false);assert.equal(q.feesIncluded,false);
 assert.equal(calculateQuote({...base,amount:'1',rate:'3'}).xlmAmount,'0.3333334');
 assert.equal(calculateQuote({...base,amount:'1',rate:'3',direction:'buy'}).xlmAmount,'0.3333333');
});
function fakeResponse(){return {headers:{},setHeader(k,v){this.headers[k]=v;},end(s){this.body=JSON.parse(s);}};}
const query='currency=BOB&amount=50&direction=pay&mode=';
test('API serves sandbox without provider calls; rejects unsupported currencies, duplicate parameters and writes',async()=>{
 let calls=0;const handler=createQuoteHandler({fetcher:async()=>{calls++;throw Error('unexpected');}});
 const res=fakeResponse();await handler({method:'GET',url:'/api/smart-quote?'+query+'sandbox'},res);assert.equal(res.statusCode,200);assert.equal(res.body.xlmAmount,'25.0000000');assert.equal(calls,0);
 for(const url of ['/api/smart-quote?'+query+'sandbox&amount=1','/api/smart-quote?'+query.replace('BOB','USD')+'sandbox','/api/smart-quote?'+query+'production']){const r=fakeResponse();await handler({method:'GET',url},r);assert.equal(r.statusCode,400);}
 const denied=fakeResponse();await handler({method:'POST',url:'/api/smart-quote'},denied);assert.equal(denied.statusCode,405);assert.equal(denied.headers.Allow,'GET');
});
test('reference API fails closed when provider is unavailable, then returns a clearly attributed estimate',async()=>{
 let bad=true;const handler=createQuoteHandler({fetcher:async(url)=>{assert.equal(url,'https://api.coinbase.com/v2/exchange-rates?currency=XLM');return bad?{ok:false}:{ok:true,json:async()=>({data:{currency:'XLM',rates:{BOB:'1.6'}}})};}});
 let r=fakeResponse();await handler({method:'GET',url:'/api/smart-quote?'+query+'reference'},r);assert.equal(r.statusCode,503);assert.equal(r.body.xlmAmount,undefined);
 bad=false;r=fakeResponse();await handler({method:'GET',url:'/api/smart-quote?'+query+'reference'},r);assert.equal(r.statusCode,200);assert.equal(r.body.xlmAmount,'31.2500000');assert.equal(r.body.source,'coinbase-reference');assert.equal(r.body.settlementEnabled,false);
});
test('browser accepts only matching unexpired read-only quotes',async()=>{
 const args={amount:'50',direction:'pay',mode:'sandbox'};
 const q=calculateQuote(args);
 assert.deepEqual(await requestSmartQuote(args,async()=>({ok:true,json:async()=>q})),q);
 for(const invalid of [{...q,bobAmount:'51.00'},{...q,settlementEnabled:true},{...q,expiresAt:'2000-01-01T00:00:00Z'},{...q,source:'coinbase-reference'}])await assert.rejects(requestSmartQuote(args,async()=>({ok:true,json:async()=>invalid})));
});

test('production proxy metadata does not change quotes; normalized Vercel query is supported',async()=>{
 const handler=createQuoteHandler({fetcher:async()=>{throw Error('unexpected');}});
 const params={currency:'BOB',amount:'50',direction:'pay',mode:'sandbox'};
 for(const req of [
   {method:'GET',url:'/api/smart-quote?'+query+'sandbox&_vercel_share=fixture-token'},
   {method:'GET',url:'/api/smart-quote',query:params},
   {method:'GET',url:'/api/smart-quote?'+query+'sandbox',query:params}
 ]){const res=fakeResponse();await handler(req,res);assert.equal(res.statusCode,200);assert.equal(res.body.xlmAmount,'25.0000000');assert.equal(res.body.settlementEnabled,false);}
 for(const req of [
   {method:'GET',url:'/api/smart-quote',query:{...params,amount:['50','51']}},
   {method:'GET',url:'/api/smart-quote?'+query+'sandbox',query:{...params,amount:'51'}}
 ]){const res=fakeResponse();await handler(req,res);assert.equal(res.statusCode,400);}
});
