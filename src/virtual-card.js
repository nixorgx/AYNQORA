import { isPublicKey } from './utils.js';
import { isCardTheme } from './card-themes.js';

const CARD_PATTERN = /^AYN-[0-9A-F]{20}$/;
export const WALLET_NOT_VERIFIED = 'Verifica la propiedad de tu billetera antes de emitir la tarjeta.';

// The issue policy rejects (42501 / "violates row-level security") an address that is not a wallet the user verified.
function isRlsRejection(error) {
  return Boolean(error) && (error.code === '42501' || /row-level security/i.test(String(error.message || '')));
}

export function isVirtualCardId(value) {
  return CARD_PATTERN.test(String(value || ''));
}

export function formatVirtualCardId(value) {
  if (!isVirtualCardId(value)) return '';
  return 'AYN ' + value.slice(4).match(/.{4}/g).join('  ');
}

export function virtualCardPayUrl(id, origin = 'https://aynqora.vercel.app') {
  if (!isVirtualCardId(id)) throw new Error('El identificador de la tarjeta no es válido.');
  const parsed = new URL(origin);
  if (!['https:', 'http:'].includes(parsed.protocol)) throw new Error('Origen inválido.');
  return parsed.origin + '/#/pay/' + id;
}

export function parseVirtualCardQr(input, origin = 'https://aynqora.vercel.app') {
  const value=String(input||'').trim();
  if(isVirtualCardId(value))return value;
  let url;
  try {url=new URL(value);}catch{return null;}
  if(!['https:','http:'].includes(url.protocol))return null;
  const trusted=new URL(origin).origin;
  if(url.origin!==trusted&&url.origin!=='https://aynqora.vercel.app')return null;
  const match=/^#\/pay\/(AYN-[0-9A-F]{20})$/i.exec(url.hash);
  return match?match[1].toUpperCase():null;
}

export function createVirtualCardService(auth) {
  const client = auth.client;
  function requireClient() {
    if (!client) throw new Error('Inicia sesión para utilizar tu tarjeta virtual.');
    return client;
  }
  async function getCard(userId) {
    if (!userId) throw new Error('No se pudo verificar el usuario.');
    const { data, error } = await requireClient().from('ayn_virtual_cards')
      .select('public_id,wallet_address,network,issued_at,theme')
      .eq('user_id', userId).maybeSingle();
    if (error) throw new Error(error.message || 'No se pudo consultar tu tarjeta.');
    return data || null;
  }
  async function issueCard(userId, address, theme = 'original') {
    if (!userId || !isPublicKey(address)) throw new Error('Vincula una dirección pública Stellar válida.');
    if (!isCardTheme(theme)) throw new Error('Selecciona un diseño de tarjeta válido.');
    const { data, error } = await requireClient().from('ayn_virtual_cards')
      .insert({ user_id: userId, wallet_address: address, theme })
      .select('public_id,wallet_address,network,issued_at,theme').single();
    if (error?.code === '23505') {
      const existing = await getCard(userId);
      if (existing) return existing;
      throw new Error('No se pudo asignar el identificador. Vuelve a intentarlo.');
    }
    if (isRlsRejection(error)) throw new Error(WALLET_NOT_VERIFIED);
    if (error) throw new Error(error.message || 'No se pudo emitir tu tarjeta.');
    if (!isVirtualCardId(data?.public_id) || data.wallet_address !== address) {
      throw new Error('La tarjeta emitida no superó la comprobación.');
    }
    return data;
  }
  async function updateCardTheme(userId, theme) {
    if (!userId) throw new Error('Inicia sesión para personalizar tu tarjeta.');
    if (!isCardTheme(theme)) throw new Error('El diseño de tarjeta seleccionado no es válido.');
    const { data, error } = await requireClient().from('ayn_virtual_cards')
      .update({ theme })
      .eq('user_id', userId)
      .select('public_id,wallet_address,network,issued_at,theme').single();
    if (error) throw new Error(error.message || 'No se pudo guardar tu diseño.');
    if (!isVirtualCardId(data?.public_id) || data.theme !== theme) {
      throw new Error('No se pudo confirmar el nuevo diseño.');
    }
    return data;
  }
  async function resolveCard(publicId) {
    if (!isVirtualCardId(publicId)) throw new Error('El identificador AYNQORA no es válido.');
    const { data, error } = await requireClient().rpc('resolve_ayn_virtual_card', { p_public_id: publicId });
    if (error) throw new Error(error.message || 'No se pudo consultar la tarjeta.');
    const row = Array.isArray(data) ? data[0] : null;
    if (!row) return null;
    if (row.public_id !== publicId || row.network !== 'testnet' || !isPublicKey(row.wallet_address)) {
      throw new Error('Los datos de la tarjeta no son válidos.');
    }
    return row;
  }
  return { getCard, issueCard, updateCardTheme, resolveCard };
}
