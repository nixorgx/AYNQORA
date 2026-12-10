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
