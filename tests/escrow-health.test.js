// Escrow configuration health: the configured factory must still exist on Testnet and run an allowed WASM.
// Trustless Work redeploys the factory (new address and hash) on every beta release, so a stale allowlist
// makes every escrow deploy fail closed; this check turns that silent failure into a visible alert.
// Soroban RPC is simulated; the ledger entry XDR is built with the real SDK so parsing is exercised for real.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Address, xdr } from '@stellar/stellar-sdk';
import { readContractWasmHash, checkEscrowHealth } from '../api/_lib/escrow-health.js';
import { createEscrowHealthHandler, HEALTH_CACHE_MS } from '../api/escrow-health.js';
import { escrowConfig } from '../api/_lib/escrow-rules.js';
import { ENV, jsonResponse } from './escrow-fixtures.js';

const FACTORY = ENV.AYNQORA_ESCROW_FACTORY_CONTRACTS;
const HASH_OK = 'ab'.repeat(32);
const HASH_NEW = 'cd'.repeat(32);

function instanceEntryXdr(contractId, wasmHashHex) {
  const data = xdr.LedgerEntryData.contractData(new xdr.ContractDataEntry({
    ext: new xdr.ExtensionPoint(0),
    contract: Address.fromString(contractId).toScAddress(),
    key: xdr.ScVal.scvLedgerKeyContractInstance(),
    durability: xdr.ContractDataDurability.persistent(),
    val: xdr.ScVal.scvContractInstance(new xdr.ScContractInstance({
      executable: xdr.ContractExecutable.contractExecutableWasm(Buffer.from(wasmHashHex, 'hex')),
      storage: null,
    })),
  }));
  return data.toXDR('base64');
}

function rpc({ entries, status = 200, throws = false } = {}) {
  const calls = [];
  const fetchImpl = async (url, options) => {
    calls.push({ url, options });
    if (throws) throw new Error('network');
    if (status !== 200) return jsonResponse(status, {});
    return jsonResponse(200, { jsonrpc: '2.0', id: 1, result: { entries, latestLedger: 100 } });
  };
  return { fetchImpl, calls };
}

const configWith = hashes => escrowConfig({ ...ENV, AYNQORA_ESCROW_WASM_HASHES: hashes });

test('readContractWasmHash devuelve el hash Wasm del contrato en hex', async () => {
  const { fetchImpl, calls } = rpc({ entries: [{ xdr: instanceEntryXdr(FACTORY, HASH_OK) }] });
  assert.equal(await readContractWasmHash({ fetchImpl, contractId: FACTORY }), HASH_OK);
  assert.equal(calls[0].options.redirect, 'error');
  assert.equal(JSON.parse(calls[0].options.body).method, 'getLedgerEntries');
});

test('readContractWasmHash devuelve null cuando el contrato no existe', async () => {
  const { fetchImpl } = rpc({ entries: [] });
  assert.equal(await readContractWasmHash({ fetchImpl, contractId: FACTORY }), null);
});

test('readContractWasmHash falla de forma explícita ante red caída o respuesta mal formada', async () => {
  await assert.rejects(readContractWasmHash({ fetchImpl: rpc({ throws: true }).fetchImpl, contractId: FACTORY }), /unavailable/);
  await assert.rejects(readContractWasmHash({ fetchImpl: rpc({ status: 500 }).fetchImpl, contractId: FACTORY }), /unavailable/);
  await assert.rejects(readContractWasmHash({ fetchImpl: rpc({ entries: [{ xdr: 'no-es-xdr' }] }).fetchImpl, contractId: FACTORY }), /malformed/);
  await assert.rejects(readContractWasmHash({ fetchImpl: rpc({ entries: [] }).fetchImpl, contractId: 'GNOCONTRATO' }), /invalid_contract/);
});

test('checkEscrowHealth: ok cuando la factory existe y su hash está permitido', async () => {
  const { fetchImpl } = rpc({ entries: [{ xdr: instanceEntryXdr(FACTORY, HASH_OK) }] });
  const health = await checkEscrowHealth({ config: configWith(HASH_OK), fetchImpl });
  assert.deepEqual(health, { ok: true, status: 'ok', factories: 1, factoriesOk: 1, wasmChecked: true });
});

test('checkEscrowHealth: stale cuando Trustless Work cambió el hash de la factory', async () => {
  const { fetchImpl } = rpc({ entries: [{ xdr: instanceEntryXdr(FACTORY, HASH_NEW) }] });
  const health = await checkEscrowHealth({ config: configWith(HASH_OK), fetchImpl });
  assert.equal(health.ok, false);
  assert.equal(health.status, 'stale');
  assert.equal(health.factoriesOk, 0);
});

test('checkEscrowHealth: stale cuando la factory ya no existe en la red', async () => {
  const { fetchImpl } = rpc({ entries: [] });
  const health = await checkEscrowHealth({ config: configWith(HASH_OK), fetchImpl });
  assert.equal(health.status, 'stale');
  assert.equal(health.ok, false);
});

test('checkEscrowHealth: sin lista de hashes solo comprueba que la factory exista', async () => {
  const { fetchImpl } = rpc({ entries: [{ xdr: instanceEntryXdr(FACTORY, HASH_NEW) }] });
  const health = await checkEscrowHealth({ config: configWith(''), fetchImpl });
  assert.deepEqual(health, { ok: true, status: 'ok', factories: 1, factoriesOk: 1, wasmChecked: false });
});

test('checkEscrowHealth: unknown (no stale) cuando el RPC no responde, para no dar falsas alarmas', async () => {
  const health = await checkEscrowHealth({ config: configWith(HASH_OK), fetchImpl: rpc({ throws: true }).fetchImpl });
  assert.equal(health.status, 'unknown');
  assert.equal(health.ok, false);
});

function call(handler, { method = 'GET' } = {}) {
  const headers = {};
  const res = { statusCode: 0, setHeader: (k, v) => { headers[k.toLowerCase()] = v; }, end(body) { this.body = body; } };
  return handler({ method, headers: {} }, res).then(() => ({ status: res.statusCode, headers, json: JSON.parse(res.body) }));
}

test('GET /api/escrow-health expone solo el estado, nunca direcciones ni hashes', async () => {
  const { fetchImpl } = rpc({ entries: [{ xdr: instanceEntryXdr(FACTORY, HASH_OK) }] });
  const handler = createEscrowHealthHandler({ env: { ...ENV, AYNQORA_ESCROW_WASM_HASHES: HASH_OK }, fetchImpl, now: () => 1 });
  const out = await call(handler);
  assert.equal(out.status, 200);
  assert.deepEqual(out.json, { ok: true, status: 'ok', factories: 1, factoriesOk: 1, wasmChecked: true });
  const text = JSON.stringify(out.json);
  assert.ok(!text.includes(FACTORY) && !text.includes(HASH_OK));
  assert.equal(out.headers['cache-control'], 'no-store');
});

test('GET /api/escrow-health responde stale con 200 y el flujo de pagos sigue intacto', async () => {
  const { fetchImpl } = rpc({ entries: [{ xdr: instanceEntryXdr(FACTORY, HASH_NEW) }] });
  const handler = createEscrowHealthHandler({ env: { ...ENV, AYNQORA_ESCROW_WASM_HASHES: HASH_OK }, fetchImpl, now: () => 1 });
  const out = await call(handler);
  assert.equal(out.status, 200);
  assert.deepEqual(out.json, { ok: false, status: 'stale', factories: 1, factoriesOk: 0, wasmChecked: true });
});

for (const [reason, overrides] of [
  ['missing_api_key', { TRUSTLESS_WORK_API_KEY: '' }],
  ['invalid_api_key', { TRUSTLESS_WORK_API_KEY: 'bad key' }],
  ['invalid_api_url', { TRUSTLESS_WORK_API_URL: 'https://example.invalid/private' }],
  ['invalid_role_address', { AYNQORA_ESCROW_ADMIN_ADDRESS: '' }],
  ['invalid_role_address', { AYNQORA_ESCROW_RESOLVER_ADDRESS: 'bad-address' }],
  ['overlapping_roles', { AYNQORA_ESCROW_ADMIN_ADDRESS: ENV.AYNQORA_ESCROW_PLATFORM_ADDRESS }],
  ['invalid_usdc_issuer', { USDC_ISSUER: 'bad-issuer' }],
  ['invalid_factory_allowlist', { AYNQORA_ESCROW_FACTORY_CONTRACTS: '' }],
  ['invalid_factory_allowlist', { AYNQORA_ESCROW_FACTORY_CONTRACTS: FACTORY + ',bad-contract' }],
  ['invalid_wasm_allowlist', { AYNQORA_ESCROW_WASM_HASHES: '0x' + HASH_OK }],
  ['invalid_supabase_config', { SUPABASE_SERVICE_ROLE_KEY: '' }],
  ['invalid_supabase_config', { SUPABASE_SERVICE_ROLE_KEY: ENV.SUPABASE_PUBLISHABLE_KEY }],
  ['invalid_app_domain', { VERCEL_ENV: 'production', AYNQORA_APP_DOMAIN: 'https://example.invalid' }],
]) {
  const field = Object.keys(overrides).at(-1);
  const problem = overrides[field] === '' ? 'ausente' : 'inválido';
  test(`GET /api/escrow-health devuelve ${reason} para el campo ${field} ${problem}`, async () => {
    const { fetchImpl, calls } = rpc();
    const handler = createEscrowHealthHandler({ env: { ...ENV, ...overrides }, fetchImpl, now: () => 1 });
    const out = await call(handler);
    assert.equal(out.status, 200);
    assert.equal(out.headers['cache-control'], 'no-store');
    assert.deepEqual(out.json, { ok: false, status: 'disabled', reason });
    assert.equal(calls.length, 0);
  });
}

test('GET /api/escrow-health prioriza el primer bloqueo aunque haya una respuesta válida en caché', async () => {
  const { fetchImpl, calls } = rpc({ entries: [{ xdr: instanceEntryXdr(FACTORY, HASH_OK) }] });
  const env = { ...ENV, VERCEL_ENV: 'production', AYNQORA_APP_DOMAIN: 'aynqora.vercel.app' };
  const handler = createEscrowHealthHandler({ env, fetchImpl, now: () => 42 });
  assert.equal((await call(handler)).json.status, 'ok');
  delete env.AYNQORA_ESCROW_PLATFORM_ADDRESS;
  delete env.SUPABASE_SERVICE_ROLE_KEY;
  assert.deepEqual((await call(handler)).json, { ok: false, status: 'disabled', reason: 'invalid_role_address' });
  env.AYNQORA_ESCROW_PLATFORM_ADDRESS = ENV.AYNQORA_ESCROW_PLATFORM_ADDRESS;
  assert.equal((await call(handler)).json.reason, 'invalid_supabase_config');
  assert.equal(calls.length, 1);
});

test('GET /api/escrow-health solo acepta GET y cachea la consulta al RPC', async () => {
  const { fetchImpl, calls } = rpc({ entries: [{ xdr: instanceEntryXdr(FACTORY, HASH_OK) }] });
  let clock = 1000;
  const handler = createEscrowHealthHandler({ env: { ...ENV, AYNQORA_ESCROW_WASM_HASHES: HASH_OK }, fetchImpl, now: () => clock });
  assert.equal((await call(handler, { method: 'POST' })).status, 405);
  await call(handler);
  clock += HEALTH_CACHE_MS - 1;
  await call(handler);
  assert.equal(calls.length, 1, 'segunda llamada dentro de la ventana usa la caché');
  clock += 2;
  await call(handler);
  assert.equal(calls.length, 2, 'pasada la ventana vuelve a consultar');
});
