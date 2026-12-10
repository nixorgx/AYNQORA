import { isPublicKey,cleanAmount,PASS_PHRASE,makePaymentUri } from './utils.js';

/** Parse only SEP-7 Testnet payment URIs; never follow untrusted scanned URLs. */
export function parseTestnetPaymentUri(input) {
  const uri=String(input||'').trim();
  if(uri.length>2048 || !uri.startsWith('web+stellar:pay?')) throw new Error('El código QR no contiene una solicitud SEP-7 válida.');
  let params;
  try{params=new URL(uri).searchParams;}catch{throw new Error('Solicitud mal formada.');}
  const allowed=new Set(['destination','amount','asset_code','asset_issuer','memo','memo_type','network_passphrase']);
  for(const k of params.keys()) if(!allowed.has(k)) throw new Error('Esta solicitud contiene parámetros incompatibles.');
  for(const k of allowed) if(params.getAll(k).length>1) throw new Error('La solicitud tiene valores duplicados.');
  if(params.get('network_passphrase')!==PASS_PHRASE) throw new Error('Solo se admiten pagos en Stellar Testnet.');
  const destination=params.get('destination')||'';
  const amount=cleanAmount(params.get('amount'));
  const assetCode=params.get('asset_code')||'XLM';
  const assetIssuer=params.get('asset_issuer')||'';
  const memo=params.get('memo')||'';
  if(!isPublicKey(destination)||!amount) throw new Error('Destinatario o monto inválido.');
  if(assetCode!=='XLM') throw new Error('El escáner de esta versión admite únicamente XLM de prueba.');
  if(assetIssuer) throw new Error('Emisor inesperado para XLM.');
  if(memo && (params.get('memo_type')!=='MEMO_TEXT'||new TextEncoder().encode(memo).length>28)) throw new Error('Memo incompatible.');
  if(!memo && params.has('memo_type')) throw new Error('Se especificó un memo vacío.');
  return {destination,amount,memo,assetCode,assetIssuer};
}
