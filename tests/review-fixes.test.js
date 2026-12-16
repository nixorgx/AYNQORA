import test from 'node:test';
import assert from 'node:assert/strict';
import { USDC_TESTNET_ISSUER, shorten, truncate, countLabel, toastDuration, newAnnouncements, mergeDescribedBy } from '../src/utils.js';
import { i18n } from '../src/locale.js';
import { businessCsv } from '../src/business.js';
import { escrowPanel, renderEscrowView } from '../src/escrow-view.js';
import { normalizePublicEscrow } from '../src/escrow.js';

test('shorten coerces non-strings and never splits surrogate pairs', () => {
  assert.equal(shorten(null), '—');
  assert.equal(shorten(12345678901234, 3, 2), '123…34');
  const emoji = '\u{1F600}'.repeat(20);
  const out = shorten(emoji, 3, 2);
  assert.equal(out, '\u{1F600}'.repeat(3) + '…' + '\u{1F600}'.repeat(2));
  assert.equal(shorten('abc'), 'abc');
});
test('truncate cuts by code points', () => {
  assert.equal(truncate('\u{1F600}\u{1F601}\u{1F602}', 2), '\u{1F600}\u{1F601}');
  assert.equal(truncate(undefined, 5), '');
  assert.equal(truncate('hola', 10), 'hola');
});
test('countLabel uses singular only for exactly one', () => {
  assert.equal(countLabel(1, 'movimiento', 'movimientos'), '1 movimiento');
  assert.equal(countLabel(0, 'movimiento', 'movimientos'), '0 movimientos');
  assert.equal(countLabel(12, 'cobro', 'cobros'), '12 cobros');
});
test('singular count phrases and "Mostrando X de N" translate', () => {
  assert.equal(i18n('1 movimiento consultado', 'en'), '1 transaction retrieved');
  assert.equal(i18n('1 registrada', 'fr'), '1 enregistrée');
  assert.equal(i18n('1 registrado', 'en'), '1 registered');
  assert.equal(i18n('1 movimiento', 'pt'), '1 movimentação');
  assert.equal(i18n('12 movimientos', 'en'), '12 transactions');
  assert.equal(i18n('1 solicitud', 'en'), '1 request');
  assert.equal(i18n('3 solicitudes', 'en'), '3 requests');
  assert.equal(i18n('Mostrando 25 de 40', 'en'), 'Showing 25 of 40');
  assert.equal(i18n('Ver más', 'fr'), 'Voir plus');
});
test('toast duration grows with message length and is capped', () => {
  assert.equal(toastDuration('ok'), 3600);
  assert.ok(toastDuration('x'.repeat(100)) > 3600);
  assert.equal(toastDuration('x'.repeat(5000)), 10000);
});
test('CSV quotes embedded quotes and neutralises = + - @ cells', () => {
  const labels = { headers: ['a'], status: { paid: 'p', other: 'o' } };
  const base = { id: '1', concept: '', amount: '1', assetCode: 'XLM', memo: '', status: 'paid', createdAt: '', confirmedAt: '', hash: '' };
  for (const c of ['=1+1', '+SUM(A1)', '-2+3', '@cmd']) {
    assert.ok(businessCsv([{ ...base, concept: c }], labels).includes(`"'${c}"`), c);
  }
  assert.ok(businessCsv([{ ...base, concept: 'di "hola"' }], labels).includes('"di ""hola"""'));
});

const MERCHANT = `G${'A'.repeat(55)}`;
const raw = (over = {}) => ({
  business_name: 'Café', amount: '25.5', asset_code: 'USDC', concept: 'Pedido', status: 'draft',
  expires_at: '2099-01-01T00:00:00.000Z', merchant_address: MERCHANT, wallet_verified: true, network: 'testnet', asset_issuer: USDC_TESTNET_ISSUER, ...over,
});
test('escrow page marks user content translate="no" and omits links for missing addresses', () => {
  const escrow = { ...normalizePublicEscrow(raw()), address: null };
  const html = renderEscrowView({ phase: 'ready', id: 'i', escrow, now: 0, role: 'anonymous' });
  assert.match(html, /<h1 id="escrow-heading" translate="no">/);
  assert.match(html, /<span translate="no">Pedido<\/span>/);
  assert.ok(!html.includes('/account/null') && !html.includes('/account/undefined') && !html.includes('/account/'));
});
test('escrow page shows a dash for a missing amount', () => {
  const escrow = { ...normalizePublicEscrow(raw()), amount: null, assetCode: '' };
  const html = renderEscrowView({ phase: 'ready', id: 'i', escrow, now: 0, role: 'anonymous' });
  assert.ok(!html.includes('0,00') && !html.includes('0.00'));
  assert.match(html, /pay-amount[^>]*><strong>&mdash;<\/strong>/);
});
test('escrow panel drops rows without id and reports truncated lists', () => {
  const mk = i => ({ amount: '5', assetCode: 'USDC', status: 'draft', concept: 'c', expiresAt: '2099-01-01T00:00:00Z', id: i, createdAt: '2026-01-01T00:00:00Z' });
  const list = [mk(''), ...Array.from({ length: 25 }, (_, i) => mk(`id-${i}`))];
  const html = escrowPanel({ list, available: 'enabled', now: 0, locale: 'es' });
  assert.equal((html.match(/data-escrow="/g) || []).length, 20);
  assert.match(html, /Mostrando 20 de 25/);
  assert.ok(!html.includes('data-escrow=""'));
});

test('newAnnouncements returns only unseen, non-empty, unique texts', () => {
  assert.deepEqual(newAnnouncements(['a'], ['a', ' b ', '', 'b', 'c']), ['b', 'c']);
  assert.deepEqual(newAnnouncements([], []), []);
});
test('mergeDescribedBy appends an id once', () => {
  assert.equal(mergeDescribedBy(null, 'x-error'), 'x-error');
  assert.equal(mergeDescribedBy('price-preview', 'x-error'), 'price-preview x-error');
  assert.equal(mergeDescribedBy('a x-error', 'x-error'), 'a x-error');
});
