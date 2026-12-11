import test from 'node:test';
import assert from 'node:assert/strict';
import { createDataService, friendlyRequestError, REQUEST_RATE_LIMIT_MESSAGE, REQUEST_PENDING_LIMIT_MESSAGE } from '../src/data.js';
import { i18n, LOCALES } from '../src/locale.js';

const ADDRESS = `G${'A'.repeat(55)}`;
const ID = 'e23e4567-e89b-12d3-a456-426614174000';

function failingInsert(message) {
  const table = { insert() { return { select: () => ({ single: async () => ({ data: null, error: { message } }) }) }; } };
  return createDataService({ client: { from: () => table } });
}

// ---- M1: database limits surface as readable, translated messages ----
test('the request limits raised by the database become readable messages in every language', async () => {
  const rate = failingInsert('ayn_request_rate_limited: demasiadas solicitudes en poco tiempo');
  await assert.rejects(() => rate.createRequest('u', { id: ID, address: ADDRESS, amount: '1' }), { message: REQUEST_RATE_LIMIT_MESSAGE });
  const pending = failingInsert('ayn_request_pending_limit: demasiadas solicitudes pendientes');
  await assert.rejects(() => pending.createRequest('u', { id: ID, address: ADDRESS, amount: '1' }), { message: REQUEST_PENDING_LIMIT_MESSAGE });
  for (const message of [REQUEST_RATE_LIMIT_MESSAGE, REQUEST_PENDING_LIMIT_MESSAGE]) {
    for (const locale of LOCALES.filter(l => l !== 'es')) assert.notEqual(i18n(message, locale), message, `${locale}: ${message}`);
  }
  assert.equal(friendlyRequestError('otro error'), 'otro error');
});
