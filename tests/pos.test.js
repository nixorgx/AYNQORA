import test from 'node:test';
import assert from 'node:assert/strict';
import { applyKey, clampDecimals, keyFromEvent, normalizeAmount, displayAmount, posDecimals, POS_MAX_INTEGER_DIGITS } from '../src/pos.js';
import { cleanAmount } from '../src/utils.js';

const type = (keys, options) => [...keys].reduce((value, key) => applyKey(value, key === 'b' ? 'backspace' : key, options), '');

test('digits build the amount and a single decimal point is accepted', () => {
  assert.equal(type('1250'), '1250');
  assert.equal(type('12.5'), '12.5');
  assert.equal(type('1.2.3'), '1.23');
  assert.equal(applyKey('', '.'), '0.');
});

test('leading zeros collapse', () => {
  assert.equal(type('0005'), '5');
  assert.equal(type('00'), '0');
  assert.equal(type('0.05'), '0.05');
});

test('backspace removes the last key and clear empties the amount', () => {
  assert.equal(type('12.5bb'), '12');
  assert.equal(type('1bb'), '');
  assert.equal(applyKey('', 'backspace'), '');
  assert.equal(applyKey('123.4', 'clear'), '');
});

test('decimals are limited by mode: seven for assets, two for fiat, none when zero', () => {
  assert.equal(type('1.123456789'), '1.1234567');
  assert.equal(type('1.999', { maxDecimals: posDecimals('USD') }), '1.99');
  assert.equal(applyKey('5', '.', { maxDecimals: 0 }), '5');
  assert.equal(posDecimals(''), 7);
  assert.equal(posDecimals('BOB'), 2);
  assert.equal(posDecimals('CLP'), 0);
  assert.equal(type('10.25', { maxDecimals: posDecimals('CLP') }), '1025');
  assert.equal(posDecimals('KRW'), 0);
  assert.equal(posDecimals('CNY'), 2);
  assert.equal(type('10.25', { maxDecimals: posDecimals('KRW') }), '1025');
  assert.equal(type('1.999', { maxDecimals: posDecimals('CNY') }), '1.99');
  assert.equal(clampDecimals('1.23456', 2), '1.23');
  assert.equal(clampDecimals('12', 2), '12');
  assert.equal(clampDecimals('3.5', 0), '3');
});

test('the integer part is capped so the amount always passes cleanAmount', () => {
  const long = type('9'.repeat(POS_MAX_INTEGER_DIGITS + 3));
  assert.equal(long.length, POS_MAX_INTEGER_DIGITS);
  assert.ok(cleanAmount(long));
});

test('unknown keys leave the amount unchanged', () => {
  assert.equal(applyKey('12', 'x'), '12');
  assert.equal(applyKey('12', '10'), '12');
});

test('a dangling decimal point is dropped before validation', () => {
  assert.equal(normalizeAmount('12.'), '12');
  assert.equal(cleanAmount(normalizeAmount('12.')), '12');
  assert.equal(cleanAmount(normalizeAmount('0.')), null);
  assert.equal(cleanAmount(normalizeAmount('')), null);
  assert.equal(displayAmount(''), '0');
  assert.equal(displayAmount('4.'), '4.');
});

test('physical keyboard events map to keypad keys', () => {
  assert.equal(keyFromEvent({ key: '7' }), '7');
  assert.equal(keyFromEvent({ key: '.' }), '.');
  assert.equal(keyFromEvent({ key: ',' }), '.');
  assert.equal(keyFromEvent({ key: 'Backspace' }), 'backspace');
  assert.equal(keyFromEvent({ key: 'Enter' }), 'enter');
  assert.equal(keyFromEvent({ key: 'a' }), null);
  assert.equal(keyFromEvent({ key: 'Tab' }), null);
  assert.equal(keyFromEvent(null), null);
});
