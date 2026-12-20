// EMV merchant-presented QR reader. Recognition is not bank authorization.
const currencies=Object.freeze({'068':'BOB','840':'USD','152':'CLP','986':'BRL','484':'MXN','032':'ARS','604':'PEN','978':'EUR','410':'KRW','156':'CNY','392':'JPY','826':'GBP','356':'INR'});
export const QR_ERRORS={
 invalid:'El QR de pago tiene un formato o código de integridad inválido.',
 unsupported:'Este formato QR todavía no es compatible. Puedes introducir el importe manualmente para una prueba.',
 currency:'La moneda de este QR todavía no está habilitada para cotizaciones.',
 amount:'Introduce un importe en BOB entre 0,01 y 100.000,00, con hasta dos decimales.'
};
export function normalizeBob(value){
 if(typeof value!=='string')return null;
 const s=value.trim().replace(',','.');
 if(!/^(?:0|[1-9]\d{0,5})(?:\.\d{1,2})?$/.test(s))return null;
 const [a,b='']=s.split('.'),n=BigInt(a)*100n+BigInt(b.padEnd(2,'0'));
 if(n<1n||n>10000000n)return null;
 return a+'.'+b.padEnd(2,'0');
}
export function crc16(value){
 let crc=0xffff;
 for(const byte of new TextEncoder().encode(value)){
  crc^=byte<<8;
  for(let i=0;i<8;i++)crc=((crc&0x8000)?(crc<<1)^0x1021:crc<<1)&0xffff;
 }
 return crc.toString(16).toUpperCase().padStart(4,'0');
}
function fields(input){
 const chars=Array.from(input);const out=new Map();let i=0;
 while(i<chars.length){
  const id=chars.slice(i,i+2).join(''),len=chars.slice(i+2,i+4).join('');
  if(!/^\d{2}$/.test(id)||!/^\d{2}$/.test(len)||+len===0||out.has(id)||i+4+Number(len)>chars.length)throw new Error(QR_ERRORS.invalid);
  const v=chars.slice(i+4,i+4+Number(len)).join('');
  out.set(id,v);i+=4+Number(len);
 }
 return out;
}
const visible=(v,max)=>typeof v==='string'&&Array.from(v).length<=max&&!/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/u.test(v);
export function parseMerchantQr(input){
 const s=String(input||'');
 if(!s.startsWith('000201'))return null;
 if(s.length>2048||!/6304[0-9A-F]{4}$/.test(s)||crc16(s.slice(0,-4))!==s.slice(-4))throw new Error(QR_ERRORS.invalid);
 const m=fields(s);
 if(m.get('00')!=='01'||m.get('63')!==s.slice(-4)||!Array.from(m.keys()).some(k=>+k>=2&&+k<=51)||!(/^\d{4}$/.test(m.get('52')||''))||!(/^\d{3}$/.test(m.get('53')||''))||!(/^[A-Z]{2}$/.test(m.get('58')||''))||!visible(m.get('59'),25)||!visible(m.get('60'),15))throw new Error(QR_ERRORS.invalid);
 if(m.has('01')&&!['11','12'].includes(m.get('01')))throw new Error(QR_ERRORS.invalid);
 // A separate payment provider must validate account templates, expiration and surcharges.
 const currency=currencies[m.get('53')]||m.get('53');
 const raw=m.get('54');
 if(raw!==undefined&&(!/^\d{1,10}(?:\.\d{0,7})?$/.test(raw)||Number(raw)<=0||raw.length>13))throw new Error(QR_ERRORS.invalid);
 const amount=raw===undefined?null:currency==='BOB'?normalizeBob(raw.endsWith('.')?raw.slice(0,-1):raw):raw;
 if(raw!==undefined&&amount===null)throw new Error(QR_ERRORS.amount);
 return {kind:'emv',currency,amount,merchant:m.get('59'),country:m.get('58'),city:m.get('60'),hasSurcharge:['55','56','57'].some(k=>m.has(k))};
}
const tlv=(id,value)=>id+String(Array.from(value).length).padStart(2,'0')+value;
export function sampleMerchantQr(){
 const body=tlv('00','01')+tlv('01','12')+tlv('26',tlv('00','org.aynqora.sandbox')+tlv('01','TEST-ONLY'))+tlv('52','5812')+tlv('53','068')+tlv('54','50.00')+tlv('58','BO')+tlv('59','AYNQORA DEMO')+tlv('60','COCHABAMBA')+'6304';
 return body+crc16(body);
}
export const QUOTE_ERROR='No se pudo obtener la cotización. Intenta nuevamente.';
export async function requestSmartQuote({amount,direction,mode},fetcher=globalThis.fetch){
 const normalized=normalizeBob(amount);
 if(!normalized||!['pay','buy'].includes(direction)||!['sandbox','reference'].includes(mode))throw new Error(QR_ERRORS.amount);
 const qs=new URLSearchParams({amount:normalized,direction,mode,currency:'BOB'});
 const response=await fetcher('/api/smart-quote?'+qs,{cache:'no-store',headers:{Accept:'application/json'},signal:AbortSignal.timeout(10000)});
 if(!response.ok)throw new Error(mode==='reference'?'La cotización de mercado no está disponible. Puedes usar el modo de prueba.':QUOTE_ERROR);
 const q=await response.json();
 if(q?.currency!=='BOB'||q?.asset!=='XLM'||q.bobAmount!==normalized||q.direction!==direction||q.mode!==mode||q.settlementEnabled!==false||q.source!==(mode==='sandbox'?'aynqora-sandbox':'coinbase-reference')||!(/^(?:0|[1-9]\d{0,11})\.\d{7}$/.test(q.xlmAmount||''))||Number(q.xlmAmount)<=0||!(/^\d{1,6}\.\d{8}$/.test(q.bobPerXlm||''))||Number(q.bobPerXlm)<=0||!Number.isFinite(Date.parse(q.expiresAt))||Date.parse(q.expiresAt)<=Date.now())throw new Error(QUOTE_ERROR);
 return q;
}
