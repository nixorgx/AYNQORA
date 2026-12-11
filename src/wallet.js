import { isPublicKey, cleanAmount, PASS_PHRASE, HORIZON_ROOT } from './utils.js';

const SDK_BROWSER_URL='https://esm.sh/@stellar/stellar-sdk@16.4.1?bundle';
const checkAddress=(sdk,address)=> sdk.StrKey?.isValidEd25519PublicKey ? sdk.StrKey.isValidEd25519PublicKey(address) : isPublicKey(address);

export async function connectTestnetWallet(api=globalThis.freighterApi) {
  if(!api || typeof api.isConnected!=='function') throw new Error('Instala y desbloquea Varial (antes Freighter).');
  const c=await api.isConnected();
  if(!c?.isConnected) throw new Error('La extensión Varial no está disponible.');
  const access=await api.requestAccess();
  if(access?.error) throw new Error(access.error.message||'Autorización rechazada.');
  if(!isPublicKey(access?.address)) throw new Error('La billetera devolvió una cuenta inválida.');
  const network=await (api.getNetworkDetails?.() || api.getNetwork?.() || Promise.reject(new Error('No se pudo comprobar la red de la billetera.')));
  if(network.error) throw new Error(network.error.message||'No se pudo comprobar la red.');
  const networkName=String(network.network||'').toUpperCase();
  // A reported passphrase is authoritative; never accept a conflicting network name.
  if(network.networkPassphrase ? network.networkPassphrase!==PASS_PHRASE : networkName!=='TESTNET')
    throw new Error('Cambia la billetera a Stellar Testnet antes de continuar.');
  return access.address;
}


export async function sendTestnetPayment(params,opts={}) {
  const sdk=opts.sdk || await import(SDK_BROWSER_URL);
  const api=opts.api || globalThis.freighterApi;
  if(!api || typeof api.signTransaction!=='function') throw new Error('Se requiere una billetera Varial compatible para firmar.');
  const source=String(params.source||'');const destination=String(params.destination||'');
  const amount=cleanAmount(params.amount);const memo=String(params.memo||'').trim();
  if(!checkAddress(sdk,source)||!checkAddress(sdk,destination)) throw new Error('Una de las direcciones Stellar no es válida.');
  if(source===destination) throw new Error('No se permiten pagos a la misma cuenta.');
  if(!amount) throw new Error('El monto debe ser positivo y tener como máximo siete decimales.');
  if(new TextEncoder().encode(memo).length>28) throw new Error('El memo supera los 28 bytes permitidos.');
  const walletAddress=await connectTestnetWallet(api);
  if(walletAddress!==source) throw new Error('La cuenta de la billetera no coincide con el remitente seleccionado.');
  const Horizon=sdk.Horizon?.Server ? sdk.Horizon : {Server:sdk.Server};
  const server=opts.server || new Horizon.Server(HORIZON_ROOT);
  const account=await server.loadAccount(source);
  try {await server.loadAccount(destination);}catch(err){throw new Error('La cuenta de destino no está activa en Testnet. No se intentará crearla automáticamente.');}
  const fee=String(await server.fetchBaseFee());
  const code=params.assetCode||'XLM';
  const issuer=params.assetIssuer||'';
  if(!/^[A-Z0-9]{1,12}$/.test(code)) throw new Error('Activo no válido.');
  if(code!=='XLM'&&!checkAddress(sdk,issuer)) throw new Error('El emisor del activo no es válido.');
  const asset=code==='XLM'?sdk.Asset.native():new sdk.Asset(code,issuer);
  const balance=(account.balances||[]).find(b=>code==='XLM'?b.asset_type==='native':b.asset_code===code&&b.asset_issuer===issuer);
  if(!balance || Number(balance.balance)<Number(amount)) throw new Error('El saldo disponible es insuficiente.');

  const txBuilder=new sdk.TransactionBuilder(account,{fee,networkPassphrase:sdk.Networks.TESTNET})
    .addOperation(sdk.Operation.payment({destination,asset,amount}));
  if(memo)txBuilder.addMemo(sdk.Memo.text(memo));
  const unsigned=txBuilder.setTimeout(60).build();
  const unsignedHash=unsigned.hash().toString('hex');
  // Freighter/Varial versions differ in their handling of the network-name option.
  // Supply only the explicit passphrase so the wallet cannot fall back to Mainnet.
  const response=await api.signTransaction(unsigned.toXDR(),{networkPassphrase:PASS_PHRASE,address:source});
  if(response.error) throw new Error(response.error.message||'La firma fue rechazada.');
  if(!response.signedTxXdr) throw new Error('La billetera no devolvió una firma válida.');
  const signed=sdk.TransactionBuilder.fromXDR(response.signedTxXdr,sdk.Networks.TESTNET);
  if(signed.hash().toString('hex')!==unsignedHash) throw new Error('La billetera devolvió una transacción diferente a la revisada.');
  const result=await server.submitTransaction(signed);
  if(result?.successful!==true||!/^[a-f0-9]{64}$/i.test(result.hash||'')) throw new Error('La red no confirmó la transferencia.');
  return {hash:result.hash,ledger:result.ledger||null,confirmed:true,network:'testnet'};
}
