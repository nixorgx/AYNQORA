export const PASS_PHRASE = 'Test SDF Network ; September 2015';
export const EXPLORER_ROOT = 'https://stellar.expert/explorer/testnet';
export const HORIZON_ROOT = 'https://horizon-testnet.stellar.org';

// Stellar public keys are 56 chars, base32 uppercase, and begin with G.
// Horizon performs the final StrKey checksum/account existence verification.
export function isPublicKey(value) {
  return /^G[A-Z2-7]{55}$/.test(String(value || '').trim());
}

export function isTransactionHash(value) {
  return /^[a-f\d]{64}$/i.test(String(value || '').trim());
}

export function cleanAmount(input) {
  const value = String(input ?? '').trim();
  if (!/^(?:0|[1-9]\d{0,9})(?:\.\d{1,7})?$/.test(value)) return null;
  if (!(Number(value) > 0) || !Number.isFinite(Number(value))) return null;
  return value;
}

export function shorten(value, before = 7, after = 5) {
  if (!value) return '\u2014';
  if (value.length <= before + after + 3) return value;
  return `${value.slice(0, before)}\u2026${value.slice(-after)}`;
}

export function amountToUnits(value) {
  const clean = cleanAmount(value);
  if (!clean) return null;
  const [whole, fraction = ''] = clean.split('.');
  return BigInt(whole) * 10000000n + BigInt(fraction.padEnd(7,'0'));
}

export function formatAmount(value, min = 2, max = 7) {
  const number = Number(value);
  if (!Number.isFinite(number)) return '\u2014';
  return new Intl.NumberFormat('es-BO', {minimumFractionDigits: min, maximumFractionDigits: max}).format(number);
}

export function formatDate(value) {
  if (!value) return '\u2014';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '\u2014';
  return new Intl.DateTimeFormat('es-BO',{day:'2-digit',month:'short',hour:'2-digit',minute:'2-digit'}).format(date);
}

export function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, char => ({
    '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'
  })[char]);
}

export function makePaymentUri({ address, amount, memo = '', assetCode = 'XLM', assetIssuer = '' }) {
  if (!isPublicKey(address)) throw new Error('Direcci\u00f3n Stellar no v\u00e1lida.');
  const clean = cleanAmount(amount);
  if (!clean) throw new Error('Introduce un monto mayor a cero con hasta siete decimales.');
  if (!/^[A-Z0-9]{1,12}$/.test(assetCode)) throw new Error('Activo no v\u00e1lido.');
  if (assetCode !== 'XLM' && !isPublicKey(assetIssuer)) throw new Error('El activo requiere un emisor v\u00e1lido.');
  if (String(memo).length > 28) throw new Error('La referencia admite hasta 28 caracteres.');
  const params = new URLSearchParams({ destination:address, amount:clean });
  if (assetCode !== 'XLM') {
    params.set('asset_code',assetCode);
    params.set('asset_issuer',assetIssuer);
  }
  if (memo) {
    params.set('memo',memo);
    params.set('memo_type','MEMO_TEXT');
  }
  params.set('network_passphrase',PASS_PHRASE);
  return `web+stellar:pay?${params.toString()}`;
}

export function classifyPayment(op, address) {
  const incoming = op.to === address;
  const outgoing = op.from === address;
  const asset = op.asset_type === 'native' ? 'XLM' : op.asset_code || '?';
  return {
    id: String(op.id || ''),
    hash: String(op.transaction_hash || ''),
    direction: incoming ? 'received' : outgoing ? 'sent' : 'other',
    other: incoming ? op.from : op.to,
    amount: String(op.amount || ''),
    asset,
    issuer: op.asset_issuer || '',
    timestamp: op.created_at || '',
    type: op.type || '',
  };
}

export function deriveBalances(account) {
  return (account?.balances || []).filter(b => b.asset_type === 'native' || b.asset_code).map(b => ({
    code:b.asset_type === 'native' ? 'XLM' : b.asset_code,
    amount:String(b.balance),
    issuer:b.asset_type === 'native' ? '' : b.asset_issuer || '',
  }));
}

export function explorerTx(hash) { return `${EXPLORER_ROOT}/tx/${encodeURIComponent(hash)}`; }
export function explorerAccount(key) { return `${EXPLORER_ROOT}/account/${encodeURIComponent(key)}`; }

export function uniqueRequestId() {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  // Only used for local IDs, not for secrets or cryptographic signing.
  return `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

export function makeMemo(id) {
  // Text memos support up to 28 UTF-8 bytes; use a short ASCII reference.
  return 'AQ' + id.replace(/[^a-zA-Z0-9]/g,'').slice(0,17).toUpperCase();
}
