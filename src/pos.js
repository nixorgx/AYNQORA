// "Cobrar" point-of-sale: pure keypad logic (no DOM). The amount is kept as the string being typed.
import { exceedsMaxAmount } from './utils.js';
import { WHOLE_AMOUNT_FIAT } from './pricing.js';

export const POS_MAX_INTEGER_DIGITS = 10;
export const POS_ASSET_DECIMALS = 7;
export const POS_FIAT_DECIMALS = 2;
export const POS_KEYS = Object.freeze(['1', '2', '3', '4', '5', '6', '7', '8', '9', '.', '0', 'backspace']);

/** Decimal places allowed while typing: zero for CLP/KRW, two for USD/BOB/CNY, seven for the asset itself. */
export const posDecimals = currency => (WHOLE_AMOUNT_FIAT.includes(currency) ? 0 : currency ? POS_FIAT_DECIMALS : POS_ASSET_DECIMALS);

/** Cuts the decimals that no longer fit (for example after switching from an asset to USD). */
export function clampDecimals(amount, maxDecimals) {
  const value = String(amount || '');
  const dot = value.indexOf('.');
  if (dot < 0) return value;
  return maxDecimals > 0 ? value.slice(0, dot + 1 + maxDecimals) : value.slice(0, dot);
}

/** Applies one key ('0'-'9', '.', 'backspace', 'clear') to the typed amount and returns the new string. */
export function applyKey(current, key, { maxDecimals = POS_ASSET_DECIMALS } = {}) {
  const value = String(current || '');
  if (key === 'clear') return '';
  if (key === 'backspace') return value.slice(0, -1);
  if (key === '.') {
    if (maxDecimals < 1 || value.includes('.')) return value;
    return value === '' ? '0.' : `${value}.`;
  }
  if (!/^[0-9]$/.test(String(key))) return value;
  const [whole, fraction] = value.split('.');
  let next;
  if (fraction !== undefined) next = fraction.length >= maxDecimals ? value : value + key;
  else if (whole === '0') next = key === '0' ? value : key;
  else next = whole.length >= POS_MAX_INTEGER_DIGITS ? value : value + key;
  // Never type past the largest amount a request can hold (9999999999).
  return exceedsMaxAmount(next) ? value : next;
}

/** Maps a physical-keyboard event to a keypad key, or null when the key is not ours. */
export function keyFromEvent(event) {
  const key = event?.key;
  if (typeof key !== 'string') return null;
  if (/^[0-9]$/.test(key)) return key;
  if (key === '.' || key === ',') return '.';
  if (key === 'Backspace') return 'backspace';
  if (key === 'Enter') return 'enter';
  return null;
}

/** The typed amount without a dangling decimal point ("12." -> "12"), ready for validation. */
export const normalizeAmount = value => String(value || '').replace(/\.$/, '');

/** What the display shows: the typed text, or 0 while empty. */
export const displayAmount = value => String(value || '') || '0';
