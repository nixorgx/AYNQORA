import {normalizeBob} from '../src/smart-qr.js';
const RATE_SCALE=100000000n;
const XLM_SCALE=10000000n;
const SANDBOX_RATE='2.00000000';
const REF_URL='https://api.coinbase.com/v2/exchange-rates?currency=XLM';
let cache=null,inFlight=null;
function parseRate(value){
 if(typeof value!=='string'||!/^\d{1,6}(?:\.\d{1,24})?$/.test(value))throw Error('invalid rate');
 const [whole,dec='']=value.split('.');
 const units=BigInt(whole)*RATE_SCALE+BigInt(dec.slice(0,8).padEnd(8,'0'));
 if(units<1n||units>100000n*RATE_SCALE)throw Error('rate unavailable');
 return units;
}
function decimal(units,scale,digits){return (units/scale).toString()+'.'+(units%scale).toString().padStart(digits,'0');}
export function calculateQuote({amount,direction,mode,rate=SANDBOX_RATE,now=Date.now(),observedAt=now}){
 const bobAmount=normalizeBob(amount);
 if(!bobAmount||!['pay','buy'].includes(direction)||!['sandbox','reference'].includes(mode))throw Error('invalid quote');
 const r=parseRate(rate);
 const cents=BigInt(bobAmount.replace('.',''));
 const numerator=cents*RATE_SCALE*XLM_SCALE,denominator=100n*r;
 // Round up for the XLM needed to cover a BOB amount; round down for a purchase estimate.
 const units=direction==='pay'?(numerator+denominator-1n)/denominator:numerator/denominator;
 if(units<1n||units>999999999999n*XLM_SCALE)throw Error('amount outside quote range');
 return {currency:'BOB',asset:'XLM',direction,mode,source:mode==='sandbox'?'aynqora-sandbox':'coinbase-reference',bobAmount,xlmAmount:decimal(units,XLM_SCALE,7),bobPerXlm:decimal(r,RATE_SCALE,8),observedAt:new Date(observedAt).toISOString(),expiresAt:new Date(now+60000).toISOString(),settlementEnabled:false,feesIncluded:false};
}
async function referenceRate(fetcher=globalThis.fetch,now=Date.now()){
 if(cache&&now-cache.observedAt<30000)return cache;
 if(inFlight)return inFlight;
 inFlight=(async()=>{
  const res=await fetcher(REF_URL,{signal:AbortSignal.timeout(6000),headers:{Accept:'application/json'},redirect:'error'});
  if(!res.ok)throw Error('provider unavailable');
  const data=(await res.json())?.data;
  if(data?.currency!=='XLM')throw Error('invalid provider currency');
  const rate=decimal(parseRate(data.rates?.BOB),RATE_SCALE,8);
  cache={rate,observedAt:Date.now()};return cache;
 })();
 try{return await inFlight;}finally{inFlight=null;}
}
function reply(res,status,data){
 res.statusCode=status;res.setHeader('Content-Type','application/json; charset=utf-8');res.setHeader('Cache-Control','no-store');res.setHeader('X-Content-Type-Options','nosniff');res.end(JSON.stringify(data));
}
export function createQuoteHandler({fetcher=globalThis.fetch}={}){
 return async(req,res)=>{
  if(req.method!=='GET'){res.setHeader('Allow','GET');return reply(res,405,{code:'METHOD_NOT_ALLOWED'});}
  const url=String(req.url||'');
  if(url.length>512)return reply(res,400,{code:'INVALID_REQUEST'});
  let query;try{query=new URL(url,'http://localhost').searchParams;}catch{return reply(res,400,{code:'INVALID_REQUEST'});}
  const keys=['amount','direction','mode','currency'];
  if([...query.keys()].some(k=>!keys.includes(k))||keys.some(k=>query.getAll(k).length!==1))return reply(res,400,{code:'INVALID_REQUEST'});
  const amount=query.get('amount'),direction=query.get('direction'),mode=query.get('mode');
  if(query.get('currency')!=='BOB'||!normalizeBob(amount)||!['pay','buy'].includes(direction)||!['sandbox','reference'].includes(mode))return reply(res,400,{code:'UNSUPPORTED_QUOTE'});
  try{
   const input=mode==='reference'?await referenceRate(fetcher):{rate:SANDBOX_RATE,observedAt:Date.now()};
   return reply(res,200,calculateQuote({amount,direction,mode,...input}));
  }catch{return reply(res,503,{code:'QUOTE_UNAVAILABLE'});}
 };
}
export default createQuoteHandler();
