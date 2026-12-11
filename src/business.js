import {amountToUnits,isTransactionHash,isPublicKey} from './utils.js';
export const BUSINESS_PERIODS=Object.freeze(['today','week','month','all']);
export const BUSINESS_STATUSES=Object.freeze(['all','paid','pending','expired']);
const dayStart=(now)=>{const d=new Date(now);d.setHours(0,0,0,0);return d;};
export function businessStatus(r,now=Date.now()){
  if(r.status==='paid'&&isTransactionHash(r.hash))return 'paid';
  if(r.status==='expired')return 'expired';
  if(r.status==='pending'){const end=Date.parse(r.expiresAt);return Number.isFinite(end)&&end<=now?'expired':'pending';}
  return 'other';
}
function eventTime(r,now){return Date.parse(businessStatus(r,now)==='paid'?(r.confirmedAt||r.createdAt):r.createdAt);}
export function businessRows(requests,{period='all',status='all',query='',now=Date.now()}={}){
  const start=dayStart(now);
  if(period==='week')start.setDate(start.getDate()-6);
  if(period==='month')start.setDate(1);
  const since=period==='all'?-Infinity:start.getTime();
  const q=String(query).trim().toLowerCase();
  return (requests||[]).filter(r=>{
    const t=eventTime(r,now);
    return (period==='all'||(Number.isFinite(t)&&t>=since&&t<=now))&&
      (status==='all'||businessStatus(r,now)===status)&&
      (!q||[r.concept,r.memo,r.id,r.hash,r.amount].some(v=>String(v||'').toLowerCase().includes(q)));
  }).sort((a,b)=>(eventTime(b,now)||0)-(eventTime(a,now)||0));
}
export function businessMetrics(rows,now=Date.now()){
  const confirmed=rows.filter(r=>businessStatus(r,now)==='paid');
  const xlm=confirmed.filter(r=>r.assetCode==='XLM'&&!r.assetIssuer);
  const total=xlm.reduce((sum,r)=>sum+(amountToUnits(r.amount)||0n),0n);
  return {total,average:xlm.length?(total+BigInt(Math.floor(xlm.length/2)))/BigInt(xlm.length):0n,paid:confirmed.length,pending:rows.filter(r=>businessStatus(r,now)==='pending').length,expired:rows.filter(r=>businessStatus(r,now)==='expired').length};
}
export function formatUnits(units,locale='es-BO'){
  const whole=units/10000000n;
  const fraction=(units%10000000n).toString().padStart(7,'0').replace(/0+$/,'').padEnd(2,'0');
  const number=new Intl.NumberFormat(locale);
  const decimal=new Intl.NumberFormat(locale).formatToParts(1.1).find(p=>p.type==='decimal')?.value||'.';
  return number.format(whole)+decimal+fraction;
}
export function businessWeek(requests,now=Date.now()){
  const days=[];
  for(let i=6;i>=0;i--){
    const start=dayStart(now);start.setDate(start.getDate()-i);
    const end=new Date(start);end.setDate(end.getDate()+1);
    const rows=requests.filter(r=>{const time=Date.parse(r.confirmedAt||r.createdAt);return businessStatus(r,now)==='paid'&&time>=start.getTime()&&time<end.getTime()&&time<=now;});
    days.push({date:start,total:businessMetrics(rows,now).total});
  }
  return days;
}
// Quote CSV fields and neutralize spreadsheet formulas in user-controlled text.
const csvCell=(value)=>{let s=String(value??'');if(/^[\s\u0000-\u001f]*[=+@-]/.test(s)||/^[\t\r\n]/.test(s))s="'"+s;return '"'+s.replace(/"/g,'""')+'"';};
export function businessCsv(rows,labels,now=Date.now()){
  const out=[labels.headers,...rows.map(r=>[r.id,r.concept,r.amount,r.assetCode,r.memo,labels.status[businessStatus(r,now)]||labels.status.other,r.createdAt,r.confirmedAt,r.hash])];
  return '\ufeff'+out.map(row=>row.map(csvCell).join(',')).join('\r\n')+'\r\n';
}

export const BUSINESS_CATEGORIES=Object.freeze(['retail','food','services','online','other']);
export function requestWorkspace(value='personal'){
  if(value!=='personal'&&value!=='business')throw new Error('Espacio de trabajo inválido.');
  return value;
}
export function isBusinessConfigured(profile){
  return Boolean(profile?.business_name?.trim().length>=2&&BUSINESS_CATEGORIES.includes(profile.category)&&isPublicKey(profile.wallet_address));
}
export function validateBusinessProfile({name,description='',category='',walletAddress=''},personalAddresses=[],existing=null){
  const normalized={business_name:String(name||'').trim(),description:String(description||'').trim().slice(0,500),category:String(category||''),wallet_address:String(walletAddress||'').trim().toUpperCase()};
  if(normalized.business_name.length<2||normalized.business_name.length>90)throw new Error('El comercio debe tener un nombre entre 2 y 90 caracteres.');
  if(!BUSINESS_CATEGORIES.includes(normalized.category))throw new Error('Selecciona el tipo de negocio.');
  if(!isPublicKey(normalized.wallet_address))throw new Error('Introduce una dirección pública Stellar válida para tu negocio.');
  if(personalAddresses.includes(normalized.wallet_address))throw new Error('La billetera del negocio debe ser distinta de la personal.');
  if(isBusinessConfigured(existing)&&existing.wallet_address!==normalized.wallet_address)throw new Error('La billetera comercial ya está configurada y no puede cambiarse.');
  return normalized;
}
