import test from 'node:test';
import assert from 'node:assert/strict';
import { APP_PAGES, resolvePage } from '../src/routes.js';

test('the point-of-sale page is a registered app page', () => {
  assert.ok(APP_PAGES.includes('charge'));
  assert.equal(new Set(APP_PAGES).size, APP_PAGES.length);
});

test('#/app/charge requires a verified session and keeps the requested page for after login', () => {
  assert.deepEqual(resolvePage('#/app/charge', false, 'anonymous'), { page: 'login', requested: 'charge' });
  assert.deepEqual(resolvePage('#/app/charge', true, 'authenticated'), { page: 'charge', requested: 'charge' });
  assert.equal(resolvePage('#/app/charge', false, 'checking').page, 'auth-loading');
});

test('explore and demo paths open the point of sale as guest', () => {
  assert.deepEqual(resolvePage('#/explore/charge'), { page: 'charge', requested: null, guest: true });
  assert.deepEqual(resolvePage('#/demo/charge', false, 'unconfigured'), { page: 'charge', requested: null, guest: true });
});

test('unknown pages still fall back to the overview', () => {
  assert.equal(resolvePage('#/explore/cobrar').page, 'overview');
  assert.equal(resolvePage('#/app/cobrar', true, 'authenticated').page, 'overview');
});

test('the receive, card and point-of-sale pages coexist', () => {
  for (const page of ['charge', 'receive', 'card']) assert.ok(APP_PAGES.includes(page), page);
  assert.deepEqual(resolvePage('#/app/receive', true, 'authenticated'), { page: 'receive', requested: 'receive' });
  assert.deepEqual(resolvePage('#/explore/card'), { page: 'card', requested: null, guest: true });
});

test('#/pay/<id> tells a stored request (UUID) from a virtual card link (AYN-...) and keeps #/pay-wallet/', () => {
  const uuid = '123e4567-e89b-42d3-a456-426614174000';
  assert.equal(resolvePage(`#/pay/${uuid}`).page, 'pay');
  assert.equal(resolvePage(`#/pay/${uuid}`).payId, uuid);
  assert.equal(resolvePage('#/pay/AYN-0123456789ABCDEF0123').page, 'pay-card');
  assert.equal(resolvePage('#/pay/ayn-0123456789abcdef0123').page, 'pay-card');
  assert.equal(resolvePage('#/pay/AYN-nope').page, 'pay');
  assert.equal(resolvePage('#/pay/AYN-nope').payId, null);
  assert.equal(resolvePage('#/pay-wallet/GAAAA').page, 'pay-wallet');
});
