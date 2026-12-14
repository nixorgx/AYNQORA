import test from 'node:test';
import assert from 'node:assert/strict';
import {
  units, amountsMatch, parseVerifyBody, isWellFormedInvoice, memoMatches, isWithinWindow,
  operationMatches, anyOperationMatches, isAllowedOrigin, corsHeaders, isRateLimited, RATE_LIMIT_MAX, resolveProductionOrigin, PRODUCTION_ORIGIN,
} from '../supabase/functions/verify-payment/logic.js';
import { amountFromRow, fromRequestRow, createDataService, REQUEST_COLUMNS } from '../src/data.js';

const DEST = 'G' + 'A'.repeat(55);
const OTHER = 'G' + 'B'.repeat(55);
const ISSUER = 'G' + 'C'.repeat(55);
const HASH = 'a'.repeat(64);
const xlmInvoice = { wallet_address: DEST, amount_text: '10.5000000', asset_code: 'XLM', asset_issuer: '', memo: 'AQ1234567890' };
const usdcInvoice = { ...xlmInvoice, asset_code: 'USDC', asset_issuer: ISSUER, amount_text: '0.0000001' };

test('units only accepts exact decimal strings, never JS numbers', () => {
  assert.equal(units('0.0000001'), 1n);
  assert.equal(units('10.5'), 105000000n);
  assert.equal(units('10.5000000'), 105000000n);
  assert.equal(units('9999999999.9999999'), 99999999999999999n);
  for (const bad of [1e-7, 10.5, '1e-7', '0.00000001', '-1', '01', '1,5', '', ' ', null, undefined, '10.', '.5', '12345678901']) {
    assert.equal(units(bad), null, String(bad));
  }
});

test('amountsMatch requires positive exact stroop equality', () => {
  assert.equal(amountsMatch('10.5', '10.5000000'), true);
  assert.equal(amountsMatch('10.5000001', '10.5000000'), false);
  assert.equal(amountsMatch('0', '0.0000000'), false);
  assert.equal(amountsMatch(10.5, '10.5'), false);
});

test('parseVerifyBody validates uuid and hash, keeps uuid for auditing', () => {
  const id = 'e23e4567-e89b-12d3-a456-426614174000';
  assert.deepEqual(parseVerifyBody({ request_id: id, transaction_hash: HASH.toUpperCase() }), { ok: true, id, hash: HASH });
  assert.deepEqual(parseVerifyBody({ request_id: id, transaction_hash: 'zz' }), { ok: false, id });
  assert.deepEqual(parseVerifyBody({ request_id: 'x', transaction_hash: HASH }), { ok: false, id: null });
  assert.deepEqual(parseVerifyBody(null), { ok: false, id: null });
  assert.deepEqual(parseVerifyBody({ request_id: [id], transaction_hash: HASH }), { ok: false, id: null });
});

test('invoice must be well formed with textual amount', () => {
  assert.equal(isWellFormedInvoice(xlmInvoice), true);
  assert.equal(isWellFormedInvoice(usdcInvoice), true);
  assert.equal(isWellFormedInvoice({ ...xlmInvoice, amount_text: undefined, amount: 10.5 }), false);
  assert.equal(isWellFormedInvoice({ ...xlmInvoice, amount_text: '0.0000000' }), false);
  assert.equal(isWellFormedInvoice({ ...xlmInvoice, asset_issuer: ISSUER }), false);
  assert.equal(isWellFormedInvoice({ ...usdcInvoice, asset_issuer: '' }), false);
  assert.equal(isWellFormedInvoice({ ...xlmInvoice, memo: '' }), false);
});

test('memo must be a text memo equal to the invoice memo', () => {
  assert.equal(memoMatches({ memo_type: 'text', memo: 'AQ1234567890' }, xlmInvoice), true);
  assert.equal(memoMatches({ memo_type: 'id', memo: 'AQ1234567890' }, xlmInvoice), false);
  assert.equal(memoMatches({ memo_type: 'text', memo: 'AQ1234567891' }, xlmInvoice), false);
});

test('time window rejects early, late and unparsable timestamps', () => {
  const created = '2026-12-10T10:00:00Z';
  const expires = '2026-12-17T10:00:00Z';
  assert.equal(isWithinWindow('2026-12-10T10:05:00Z', created, expires), true);
  assert.equal(isWithinWindow('2026-12-10T09:58:30Z', created, expires), true);
  assert.equal(isWithinWindow('2026-12-10T09:57:00Z', created, expires), false);
  assert.equal(isWithinWindow('2026-12-17T10:00:01Z', created, expires), false);
  assert.equal(isWithinWindow('nope', created, expires), false);
  assert.equal(isWithinWindow('2026-12-10T10:05:00Z', created, undefined), false);
  assert.equal(isWithinWindow('2026-12-10T10:05:00Z', null, expires), false);
});

const payment = { type: 'payment', to: DEST, asset_type: 'native', amount: '10.5000000', transaction_successful: true, transaction_hash: HASH };

test('payment matches destination, native asset and exact amount', () => {
  assert.equal(operationMatches(payment, xlmInvoice, HASH), true);
  assert.equal(operationMatches({ ...payment, to: OTHER }, xlmInvoice, HASH), false);
  assert.equal(operationMatches({ ...payment, amount: '10.4999999' }, xlmInvoice, HASH), false);
  assert.equal(operationMatches({ ...payment, asset_type: 'credit_alphanum4', asset_code: 'XLM', asset_issuer: ISSUER }, xlmInvoice, HASH), false);
  assert.equal(operationMatches({ ...payment, transaction_successful: false }, xlmInvoice, HASH), false);
  assert.equal(operationMatches({ ...payment, transaction_hash: 'b'.repeat(64) }, xlmInvoice, HASH), false);
});

test('issued asset payment requires code and issuer', () => {
  const op = { type: 'payment', to: DEST, asset_type: 'credit_alphanum4', asset_code: 'USDC', asset_issuer: ISSUER, amount: '0.0000001' };
  assert.equal(operationMatches(op, usdcInvoice, HASH), true);
  assert.equal(operationMatches({ ...op, asset_issuer: OTHER }, usdcInvoice, HASH), false);
  assert.equal(operationMatches({ ...op, asset_type: 'native' }, usdcInvoice, HASH), false);
});

test('path_payment_strict_receive compares received asset and amount, not source', () => {
  const op = {
    type: 'path_payment_strict_receive', to: DEST, asset_type: 'credit_alphanum4', asset_code: 'USDC', asset_issuer: ISSUER,
    amount: '0.0000001', source_asset_type: 'native', source_amount: '5.0000000', source_max: '6.0000000',
  };
  assert.equal(operationMatches(op, usdcInvoice, HASH), true);
  assert.equal(operationMatches({ ...op, amount: '5.0000000', source_amount: '0.0000001' }, usdcInvoice, HASH), false);
  assert.equal(operationMatches({ ...op, to: OTHER }, usdcInvoice, HASH), false);
  const xlmOp = { type: 'path_payment_strict_receive', to: DEST, asset_type: 'native', amount: '10.5', source_asset_type: 'credit_alphanum4', source_asset_code: 'USDC', source_asset_issuer: ISSUER, source_amount: '1' };
  assert.equal(operationMatches(xlmOp, xlmInvoice, HASH), true);
});

test('path_payment_strict_send and other operation types are rejected', () => {
  assert.equal(operationMatches({ ...payment, type: 'path_payment_strict_send' }, xlmInvoice, HASH), false);
  assert.equal(operationMatches({ ...payment, type: 'account_merge', into: DEST }, xlmInvoice, HASH), false);
  assert.equal(operationMatches(null, xlmInvoice, HASH), false);
});

test('create_account only for XLM invoices, destination=account, starting_balance', () => {
  const op = { type: 'create_account', account: DEST, funder: OTHER, starting_balance: '10.5000000' };
  assert.equal(operationMatches(op, xlmInvoice, HASH), true);
  assert.equal(operationMatches({ ...op, account: OTHER, funder: DEST }, xlmInvoice, HASH), false);
  assert.equal(operationMatches({ ...op, starting_balance: '10' }, xlmInvoice, HASH), false);
  assert.equal(operationMatches({ ...op, starting_balance: '0.0000001' }, usdcInvoice, HASH), false);
  assert.equal(operationMatches({ ...op, to: DEST, amount: '10.5' , account: undefined }, xlmInvoice, HASH), false);
});

test('anyOperationMatches handles malformed record lists', () => {
  assert.equal(anyOperationMatches([{ type: 'payment', to: OTHER }, payment], xlmInvoice, HASH), true);
  assert.equal(anyOperationMatches(undefined, xlmInvoice, HASH), false);
  assert.equal(anyOperationMatches({ 0: payment }, xlmInvoice, HASH), false);
});

test('CORS reflects only allowlisted origins and always varies on Origin', () => {
  for (const ok of ['https://aynqora.vercel.app', 'https://aynqora-abc123def-team.vercel.app', 'https://aynqora-git-fix-verify-team.vercel.app']) {
    assert.equal(isAllowedOrigin(ok), true, ok);
    assert.equal(corsHeaders(ok)['Access-Control-Allow-Origin'], ok);
  }
  for (const bad of ['*', 'null', '', null, undefined, 'http://aynqora.vercel.app', 'https://evil.vercel.app', 'https://aynqora.vercel.app.evil.com',
    'https://evil.com/https://aynqora.vercel.app', 'https://aynqora-x.vercel.app:8443', 'https://aynqora-.vercel.app', 'https://AYNQORA.vercel.app',
    'https://x.aynqora-a.vercel.app', `https://aynqora-${'a'.repeat(60)}.vercel.app`]) {
    assert.equal(isAllowedOrigin(bad), false, String(bad));
    assert.equal('Access-Control-Allow-Origin' in corsHeaders(bad), false);
  }
  assert.equal(corsHeaders('https://aynqora.vercel.app').Vary, 'Origin');
  assert.equal(corsHeaders(null).Vary, 'Origin');
});

test('rate limit counts the current request and fails closed', () => {
  assert.equal(isRateLimited(1), false);
  assert.equal(isRateLimited(RATE_LIMIT_MAX), false);
  assert.equal(isRateLimited(RATE_LIMIT_MAX + 1), true);
  assert.equal(isRateLimited(null), true);
  assert.equal(isRateLimited(Number.NaN), true);
});

test('client reads amounts as exact text from PostgREST', async () => {
  assert.equal(amountFromRow({ amount: 1e-7, amount_text: '0.0000001' }), '0.0000001');
  assert.equal(amountFromRow({ amount: 1e-7 }), '0.0000001');
  assert.equal(amountFromRow({ amount: 7, amount_text: '7.0000000' }), '7');
  assert.equal(amountFromRow({ amount_text: '9999999999.1234567' }), '9999999999.1234567');
  assert.equal(fromRequestRow({ amount: 25.5, amount_text: '25.5000000' }).amount, '25.5');
  const selects = [];
  const query = { eq() { return this; }, order() { return this; }, async limit() { return { data: [{ amount: 1e-7, amount_text: '0.0000001' }], error: null }; } };
  const db = createDataService({ client: { from: () => ({ select(cols) { selects.push(cols); return query; } }) } });
  const rows = await db.getRequests('user');
  assert.equal(rows[0].amount, '0.0000001');
  assert.deepEqual(selects, [REQUEST_COLUMNS]);
  assert.match(REQUEST_COLUMNS, /amount_text:amount::text/);
});

test('the production origin is configurable without widening CORS', () => {
  assert.equal(resolveProductionOrigin(undefined), PRODUCTION_ORIGIN);
  assert.equal(resolveProductionOrigin(''), PRODUCTION_ORIGIN);
  for (const bad of ['*', 'http://pay.example.com', 'https://pay.example.com/', 'https://pay.example.com/x', 'https://pay.example.com:8443',
    'https://user@pay.example.com', 'https://*.example.com', 'https://pay..example.com', 'pay.example.com', 'https://', 42, null]) {
    assert.equal(resolveProductionOrigin(bad), PRODUCTION_ORIGIN, String(bad));
  }
  const custom = resolveProductionOrigin(' https://pay.example.com ');
  assert.equal(custom, 'https://pay.example.com');
  assert.equal(isAllowedOrigin('https://pay.example.com', custom), true);
  assert.equal(corsHeaders('https://pay.example.com', custom)['Access-Control-Allow-Origin'], 'https://pay.example.com');
  // the default origin is no longer special once another one is configured, other hosts stay refused, previews stay allowed
  assert.equal(isAllowedOrigin('https://aynqora.vercel.app', custom), false);
  assert.equal(isAllowedOrigin('https://evil.example.com', custom), false);
  assert.equal(isAllowedOrigin('https://sub.pay.example.com', custom), false);
  assert.equal(isAllowedOrigin('https://aynqora-abc123-team.vercel.app', custom), true);
  assert.equal('Access-Control-Allow-Origin' in corsHeaders('https://evil.example.com', custom), false);
});
