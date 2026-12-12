import test from 'node:test';
import assert from 'node:assert/strict';
import { createDataService, callEscrowApi, fromEscrowRow, ESCROW_COLUMNS } from '../src/data.js';
import { ESCROW_ID, INTENT_ID, ISSUER, MERCHANT_USER, merchant, payer } from './escrow-fixtures.js';

function fakeClient() {
  const log = { inserts: [], rpcs: [], selects: [] };
  const row = { id: ESCROW_ID, merchant_address: merchant.address, amount_text: '5.0000000', asset_code: 'USDC', asset_issuer: ISSUER,
    concept: 'Pedido', status: 'draft', contract_id: null, payer_address: null, funded_amount_text: null, expires_at: 'x', created_at: 'y' };
  const client = {
    from(table) {
      return {
        insert(values) { log.inserts.push({ table, values }); return { select: cols => { log.selects.push(cols); return { single: async () => ({ data: row, error: null }) }; } }; },
        select(cols) { log.selects.push(cols); const q = { eq: () => q, order: () => q, limit: async () => ({ data: [row], error: null }) }; return q; },
      };
    },
    async rpc(name, args) { log.rpcs.push({ name, args }); return { data: false, error: null }; },
  };
  return { client, log };
}

test('createEscrowRequest inserts only client-grantable columns with USDC of the configured issuer', async () => {
  const { client, log } = fakeClient();
  const db = createDataService({ client });
  const created = await db.createEscrowRequest(MERCHANT_USER, { id: 'ignored-client-id', address: merchant.address, amount: '5', concept: 'Pedido' });
  assert.deepEqual(Object.keys(log.inserts[0].values).sort(),
    ['amount', 'asset_code', 'asset_issuer', 'concept', 'merchant_address', 'network', 'user_id'], 'id comes from the database');
  assert.equal(created.id, ESCROW_ID);
  await db.createEscrowRequest(MERCHANT_USER, { address: merchant.address, amount: '5', expectedPayerAddress: payer.address });
  assert.equal(log.inserts[1].values.expected_payer_address, payer.address);
  await assert.rejects(db.createEscrowRequest(MERCHANT_USER, { address: merchant.address, amount: '5', expectedPayerAddress: merchant.address }), /pagador/);
  assert.equal(log.inserts[0].table, 'ayn_escrow_requests');
  assert.equal(log.inserts[0].values.asset_issuer, ISSUER);
  assert.equal(log.selects[0], ESCROW_COLUMNS);
  assert.equal(created.amount, '5');
  assert.equal(created.status, 'draft');
  await assert.rejects(db.createEscrowRequest(MERCHANT_USER, { id: ESCROW_ID, address: merchant.address, amount: '0' }), /inválidos/);
  await assert.rejects(db.createEscrowRequest(MERCHANT_USER, { address: 'nope', amount: '1' }), /inválidos/);
  await assert.rejects(db.createEscrowRequest(MERCHANT_USER, { id: ESCROW_ID, address: merchant.address, amount: '1000001' }), /máximo/);
  await assert.rejects(db.cancelEscrowRequest(ESCROW_ID), /ya no se puede cancelar/);
  assert.deepEqual(log.rpcs[0], { name: 'ayn_escrow_cancel', args: { p_id: ESCROW_ID } });
  assert.equal((await db.getEscrowRequests(MERCHANT_USER))[0].id, ESCROW_ID);
});

test('escrow API helpers send the bearer token and surface server messages', async () => {
  const calls = [];
  const fetcher = async (url, options) => { calls.push({ url, options }); return { ok: false, status: 403, json: async () => ({ message: 'Solo el pagador.' }) }; };
  const db = createDataService({ client: null });
  const error = await db.requestEscrowAction('tok', { escrowId: ESCROW_ID, action: 'fund', signer: payer.address, amount: 99 }, fetcher).catch(e => e);
  assert.equal(error.message, 'Solo el pagador.');
  assert.equal(error.status, 403);
  assert.equal(calls[0].url, '/api/escrow-action');
  assert.equal(calls[0].options.headers.Authorization, 'Bearer tok');
  assert.deepEqual(JSON.parse(calls[0].options.body), { escrowId: ESCROW_ID, action: 'fund', signer: payer.address });
  await assert.rejects(db.requestEscrowAction('tok', { escrowId: ESCROW_ID, action: 'resolve', signer: payer.address }, fetcher), /no válida/);
  await assert.rejects(db.submitEscrowIntent('tok', { intentId: INTENT_ID, signedXdr: '' }, fetcher), /no válida/);
  await assert.rejects(callEscrowApi('/api/other', 'tok', {}, fetcher), /no válida/);
  await assert.rejects(callEscrowApi('/api/escrow-sync', '', {}, fetcher), /Inicia sesión/);
  const ok = await callEscrowApi('/api/escrow-sync', 'tok', { escrowId: ESCROW_ID }, async () => ({ ok: true, status: 200, json: async () => ({ status: 'funded' }) }));
  assert.deepEqual(ok, { status: 'funded', httpStatus: 200 });
  assert.equal(fromEscrowRow({ amount_text: '1.5000000', funded_amount_text: '1.5000000' }).fundedAmount, '1.5');
});
