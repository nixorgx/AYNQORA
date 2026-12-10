import { HORIZON_ROOT, isPublicKey, classifyPayment, deriveBalances, amountToUnits } from './utils.js';

async function getJson(path, fetcher = fetch, timeoutMs = 10000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetcher(`${HORIZON_ROOT}${path}`, { headers:{Accept:'application/json'}, signal:ctrl.signal });
    if (res.status === 404) throw new Error('La cuenta no existe o a\u00fan no est\u00e1 activada en Stellar Testnet.');
    if (!res.ok) throw new Error(`No se pudo consultar Stellar (${res.status}).`);
    return await res.json();
  } catch (error) {
    if (error?.name === 'AbortError') throw new Error('La red tard\u00f3 demasiado. Intenta actualizar.');
    if (error instanceof TypeError) throw new Error('Sin conexi\u00f3n con Stellar Testnet.');
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchAccountSnapshot(address, fetcher = fetch) {
  if (!isPublicKey(address)) throw new Error('Ingresa una direcci\u00f3n p\u00fablica Stellar v\u00e1lida.');
  const account = await getJson(`/accounts/${encodeURIComponent(address)}`, fetcher);
  // Only fetch recent actual payment operations. No invented balances or stats.
  const payments = await getJson(`/accounts/${encodeURIComponent(address)}/payments?order=desc&limit=25`, fetcher);
  return {
    address,
    balances:deriveBalances(account),
    payments:(payments._embedded?.records || [])
      .filter(p => p.type === 'payment' && (p.to === address || p.from === address))
      .map(p => classifyPayment(p,address)),
    fetchedAt:new Date().toISOString(),
  };
}

export async function verifyRequest(request, fetcher = fetch) {
  // Confirm amount+asset+issuer+destination AND memo. Never infer paid from a click.
  if (!isPublicKey(request.address)) return null;
  const payments = await getJson(`/accounts/${encodeURIComponent(request.address)}/payments?order=desc&limit=50`,fetcher);
  const candidates = (payments._embedded?.records || []).filter(p =>
    p.type === 'payment' && p.to === request.address &&
    amountToUnits(p.amount) === amountToUnits(request.amount) &&
    (p.asset_type === 'native' ? 'XLM' : p.asset_code) === request.assetCode &&
    (request.assetCode === 'XLM' || p.asset_issuer === request.assetIssuer) &&
    new Date(p.created_at).getTime() >= new Date(request.createdAt).getTime() - 30000
  );
  for (const payment of candidates.slice(0,10)) {
    if (!payment.transaction_hash) continue;
    const tx = await getJson(`/transactions/${encodeURIComponent(payment.transaction_hash)}`,fetcher);
    if (tx.successful === true && tx.memo_type === 'text' && tx.memo === request.memo) {
      return {hash:payment.transaction_hash, confirmedAt:payment.created_at};
    }
  }
  return null;
}

/** Public Testnet check for the guest workspace; NO trusted server-side receipt. */
export async function verifyTestnetPayment(request,hash,fetcher=fetch) {
  const { isTransactionHash, cleanAmount }=await import('./utils.js');
  if(!isTransactionHash(hash)||!isPublicKey(request.address)||!cleanAmount(request.amount)) throw new Error('Solicitud o hash inválido.');
  if(request.network!=='testnet'||request.assetCode!=='XLM'||request.assetIssuer) throw new Error('Solo se verifican pagos XLM en Testnet.');
  const tx=await getJson(`/transactions/${encodeURIComponent(hash.toLowerCase())}`,fetcher);
  if(tx.successful!==true || String(tx.hash||'').toLowerCase()!==hash.toLowerCase()) throw new Error('Stellar no confirmó esa transacción.');
  if(tx.memo_type!=='text'||tx.memo!==request.memo)throw new Error('El memo de la transacción no coincide con esta solicitud.');
  const date=Date.parse(tx.created_at),created=Date.parse(request.createdAt),expiry=Date.parse(request.expiresAt);
  if(!Number.isFinite(date)||!Number.isFinite(created)||!Number.isFinite(expiry)||date<created-120000||date>expiry)throw new Error('Pago fuera del período de validez.');
  const ops=await getJson(`/transactions/${encodeURIComponent(hash.toLowerCase())}/operations?limit=200`,fetcher);
  const matches=(ops._embedded?.records||[]).some(op=>op.type==='payment'&&op.to===request.address&&op.asset_type==='native'&&amountToUnits(op.amount)===amountToUnits(request.amount));
  if(!matches)throw new Error('No coincide el destinatario, el activo o el monto.');
  return {hash:hash.toLowerCase(),confirmedAt:tx.created_at,network:'testnet',confirmed:true};
}

/** Independently inspect a real, funded Mainnet account. Read-only: never sign, submit or store funds. */
export async function fetchMainnetAccountSnapshot(address, fetcher=fetch) {
  if(!isPublicKey(address)) throw new Error('Introduce una dirección pública válida (G...).');
  const controller=new AbortController();const timeout=setTimeout(()=>controller.abort(),10000);
  try {
    const response=await fetcher(`https://horizon.stellar.org/accounts/${encodeURIComponent(address)}`,{
      headers:{Accept:'application/json'},signal:controller.signal,
    });
    if(response.status===404) throw new Error('La cuenta no está activa en Stellar Mainnet.');
    if(!response.ok) throw new Error(`No se pudo consultar Mainnet (${response.status}).`);
    const account=await response.json();
    return {address,network:'public',balances:deriveBalances(account),fetchedAt:new Date().toISOString()};
  } catch(error) {
    if(error?.name==='AbortError')throw new Error('La consulta de Mainnet tardó demasiado.');
    throw error;
  } finally {clearTimeout(timeout);}
}
