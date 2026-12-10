// Run with: deno test supabase/functions/verify-payment/logic_test.ts
// The full suite lives in tests/verify-payment-logic.test.js (node --test)
// and imports the same logic.js module.
import {
  amountsMatch, isAllowedOrigin, isWithinWindow, operationMatches, units,
} from './logic.js';

function check(condition: boolean, label: string): void {
  if (!condition) throw new Error(`Falló: ${label}`);
}
const DEST = 'G' + 'A'.repeat(55);
const HASH = 'a'.repeat(64);
const invoice = { wallet_address: DEST, amount_text: '0.0000001', asset_code: 'XLM', asset_issuer: '', memo: 'AQ1234567890' };

Deno.test('units rejects numbers and scientific notation', () => {
  check(units('0.0000001') === 1n, 'decimal string');
  check(units(1e-7) === null, 'number');
  check(units('1e-7') === null, 'scientific');
  check(amountsMatch('1.5', '1.5000000'), 'trailing zeros');
});

Deno.test('accepted operation types', () => {
  check(operationMatches({ type: 'payment', to: DEST, asset_type: 'native', amount: '0.0000001' }, invoice, HASH), 'payment');
  check(operationMatches({ type: 'path_payment_strict_receive', to: DEST, asset_type: 'native', amount: '0.0000001', source_amount: '9' }, invoice, HASH), 'path receive');
  check(operationMatches({ type: 'create_account', account: DEST, starting_balance: '0.0000001' }, invoice, HASH), 'create_account');
  check(!operationMatches({ type: 'path_payment_strict_send', to: DEST, asset_type: 'native', amount: '0.0000001' }, invoice, HASH), 'strict send');
});

Deno.test('window and CORS', () => {
  check(!isWithinWindow('2026-12-10T10:00:00Z', '2026-12-10T09:00:00Z', 'bad'), 'NaN expiry');
  check(isAllowedOrigin('https://aynqora.vercel.app'), 'prod');
  check(!isAllowedOrigin('https://evil.vercel.app'), 'foreign');
});
