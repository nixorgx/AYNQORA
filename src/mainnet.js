import { escapeHtml as e } from './utils.js';
export const PUBLIC_PASSPHRASE='Public Global Stellar Network ; September 2015';
export const PUBLIC_HORIZON='https://horizon.stellar.org';
export const PUBLIC_EXPLORER='https://stellar.expert/explorer/public';
export const CIRCLE_USDC_ISSUER='GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN';

// Validate StrKey version and CRC before sending any address to Horizon.
export function account(value) {
  if (typeof value !== 'string' || !/^G[A-Z2-7]{55}$/.test(value)) throw Error('address');
  let bits=0, buffer=0, crc=0;
  const bytes=[];
  for (const ch of value) {
    buffer=(buffer<<5)|'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(ch);
    bits+=5;
    if (bits>=8) bytes.push((buffer >>> (bits-=8)) & 255);
  }
  for (const byte of bytes.slice(0,33)) {
    crc ^= byte<<8;
    for(let i=0;i<8;i++) crc=((crc<<1)^((crc&32768)?0x1021:0))&65535;
  }
  if(bytes[0]!==48 || crc!==(bytes[33]+256*bytes[34])) throw Error('address');
  return value;
}

export function mainnetReceiveUri(address) {
  return 'web+stellar:pay?destination='+account(address)+'&network_passphrase='+encodeURIComponent(PUBLIC_PASSPHRASE);
}

// This adapter exposes only a public address. Never use the shared Testnet signer.
export async function connectPublicWallet(api=globalThis.freighterApi || globalThis.varialApi, expected=null) {
  if(!api?.requestAccess || !api.getNetworkDetails) throw Error('wallet');
  const access=expected ? await api.getAddress() : await api.requestAccess();
  if(access?.error) throw Error('wallet');
  const net=await api.getNetworkDetails();
  if(net?.error || net?.unverified || net?.networkPassphrase!==PUBLIC_PASSPHRASE) throw Error('network');
  const address=account(access?.address);
  if(expected && address!==expected) throw Error('wallet');
  return address;
}

async function json(path,fetcher) {
  const ctrl=new AbortController(),timer=setTimeout(()=>ctrl.abort(),12000);
  try {
    const response=await fetcher(PUBLIC_HORIZON+path,{signal:ctrl.signal,redirect:'error',credentials:'omit',cache:'no-store',referrerPolicy:'no-referrer'});
    if (!response.ok) throw Error(response.status===404?'inactive':'horizon');
    return await response.json();
  } finally { clearTimeout(timer); }
}
function asset(row) {
  if(row.asset_type==='native') return 'XLM';
  if(row.asset_type==='credit_alphanum4' && row.asset_code==='USDC' && row.asset_issuer===CIRCLE_USDC_ISSUER) return 'USDC';
  return null;
}
export async function readPublicAccount(address,fetcher=globalThis.fetch) {
  const root='/accounts/'+account(address);
  const [a,ops]=await Promise.all([json(root,fetcher),json(root+'/payments?order=desc&limit=50&include_failed=false',fetcher)]);
  if(a.account_id!==address || !Array.isArray(a.balances) || !Array.isArray(ops?._embedded?.records)) throw Error('horizon');
  const balances=a.balances.filter(asset).map(b=>({code:asset(b),amount:b.balance,authorized:b.is_authorized!==false}));
  const payments=ops._embedded.records.filter(p=>p.type==='payment' && p.transaction_successful===true && asset(p) &&
    (p.from===address||p.to===address) && /^[a-f0-9]{64}$/.test(p.transaction_hash));
  return {address,balances,payments:payments.map(p=>({code:asset(p),hash:p.transaction_hash,amount:p.amount,
    date:p.created_at,direction:p.from===p.to?'↔':p.to===address?'↓':'↑',peer:p.to===address?p.from:p.to})),
    memoRequired:Boolean(a.data?.['config.memo_required']||a.data_attr?.['config.memo_required'])};
}

const words={
  es:['Red','Fondos reales · Solo consulta y recepción','Conectar Varial / Freighter','Consultar','Actualizar','Desconectar','Recibir en Mainnet','Pagos XLM y USDC entre los últimos 50 movimientos','Historial completo','Sin pagos compatibles','Sin línea autorizada','Revisa la dirección, el acceso de la billetera y la red Mainnet.','La cuenta exige memo. Solicita instrucciones antes de recibir.','Consulta pública','Consulta en curso…','No hay envíos ni garantías en esta red. Al salir vuelves a Testnet.','Error al consultar Horizon. Comprueba la cuenta y vuelve a intentar.'],
  en:['Network','Real funds · View and receive only','Connect Varial / Freighter','Look up','Refresh','Disconnect','Receive on Mainnet','XLM and USDC payments among the last 50 operations','Full history','No matching payments','No authorized trustline','Check the address, wallet access and Mainnet network.','Memo required. Get instructions before receiving.','Public lookup','Loading…','Sending and escrow are unavailable. Leaving returns to Testnet.','Horizon lookup failed. Check the account and retry.'],
  pt:['Rede','Fundos reais · Apenas consulta e recebimento','Conectar Varial / Freighter','Consultar','Atualizar','Desconectar','Receber na Mainnet','Pagamentos XLM e USDC nas últimas 50 operações','Histórico completo','Sem pagamentos compatíveis','Sem linha autorizada','Confira o endereço, o acesso da carteira e a Mainnet.','Memo obrigatório. Solicite instruções antes de receber.','Consulta pública','Carregando…','Sem envios ou garantias. Ao sair você volta à Testnet.','Erro no Horizon. Confira a conta e tente novamente.'],
  fr:['Réseau','Fonds réels · Consultation et réception','Connecter Varial / Freighter','Consulter','Actualiser','Déconnecter','Recevoir sur Mainnet','Paiements XLM et USDC parmi les 50 dernières opérations','Historique complet','Aucun paiement compatible','Ligne non autorisée','Vérifiez l’adresse, la connexion et le réseau Mainnet.','Mémo obligatoire. Demandez les instructions avant réception.','Consultation publique','Chargement…','Envoi et garantie indisponibles. Quitter rétablit Testnet.','Erreur Horizon. Vérifiez le compte et réessayez.']
};
export function networkPicker(main,locale){
  const w=words[locale]||words.es;
  return `<div class="form-buttons" role="group" aria-label="${w[0]}">${['Testnet','Mainnet'].map((name,i)=>`<button type="button" class="btn ${Boolean(i)===main?'btn-primary':'btn-outline'}" aria-pressed="${Boolean(i)===main}" data-action="network-${name.toLowerCase()}">${name}</button>`).join('')}</div>`;
}
export function renderPublic(m,locale){
  const w=words[locale]||words.es,s=m.snapshot;
  const button=(action,label)=>`<button type="button" class="btn btn-outline" data-action="mainnet-${action}">${label}</button>`;
  return `<section class="mainnet-section card panel" style="overflow-wrap:anywhere">
    <h2>Stellar Mainnet</h2><strong>${w[1]}</strong><p>${w[15]}</p>
    ${m.error?`<p role="alert">${w[m.error]}</p>`:''}
    ${m.busy?`<p role="status">${w[14]}</p>`:''}
    ${!m.busy&&!s?`${button('connect',w[2])}
    <form id="mainnet-lookup-form" class="mainnet-lookup"><label class="sr-only" for="mainnet-address">${w[13]}</label><input id="mainnet-address" name="address" autocomplete="off" spellcheck="false" maxlength="56" placeholder="G…" required><button class="btn btn-primary">${w[3]}</button></form>`:''}
    ${s?`<div class="address-box" translate="no">${s.address}</div>
    <div class="form-buttons">${button('refresh',w[4])}${button('disconnect',w[5])}</div>
    <div class="asset-grid">${['XLM','USDC'].map(code=>{const b=s.balances.find(x=>x.code===code);return `<div class="asset"><span>${code}</span><strong>${b?e(b.amount):'—'}</strong>${!b?.authorized?`<small>${w[10]}</small>`:''}</div>`;}).join('')}</div>
    ${m.connected?`<h3>${w[6]}</h3>${s.memoRequired?`<p>${w[12]}</p>`:'<div id="mainnet-receive-qr" style="width:fit-content;max-width:100%;padding:14px;background:white"></div>'}`:w[13]}
    <h3>${w[7]}</h3>${s.payments.map(p=>`<p><a class="text-link" target="_blank" rel="noopener noreferrer" href="${PUBLIC_EXPLORER}/tx/${p.hash}">${p.direction} ${e(p.amount)} ${p.code} ↗</a><br><small>${e(p.date)} · ${e(p.peer)}</small></p>`).join('')||w[9]}
    <p><a class="text-link" href="${PUBLIC_EXPLORER}/account/${s.address}" target="_blank" rel="noopener noreferrer">${w[8]} ↗</a></p>`:''}
  </section>`;
}
