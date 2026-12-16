// Escrow configuration health. Trustless Work redeploys its factory (new address and WASM hash) on every beta
// release, so an allowlist that no longer matches the network makes every deploy fail closed. This reads the
// configured factories straight from Soroban RPC (Testnet) and reports whether they still exist and still run an
// allowed WASM. Read-only: no Trustless Work call, no secrets. fetch is injectable; redirect 'error' and a timeout
// as every other upstream call.
// JSON-RPC method getLedgerEntries: https://developers.stellar.org/docs/data/apis/rpc/api-reference/methods/getLedgerEntries
import { Address, xdr } from '@stellar/stellar-sdk';
import { isContractId } from './escrow-rules.js';
import { SOROBAN_RPC_TESTNET } from './soroban-balance.js';

const TIMEOUT_MS = 8000;

export class HealthError extends Error {
  constructor(kind) { super('soroban_' + kind); this.kind = kind; }
}

function instanceKey(contractId) {
  return xdr.LedgerKey.contractData(new xdr.LedgerKeyContractData({
    contract: Address.fromString(contractId).toScAddress(),
    key: xdr.ScVal.scvLedgerKeyContractInstance(),
    durability: xdr.ContractDataDurability.persistent(),
  })).toXDR('base64');
}

/**
 * Returns the hex WASM hash a contract instance runs, or null when the contract does not exist.
 * Throws HealthError('invalid_contract' | 'unavailable' | 'malformed').
 */
export async function readContractWasmHash({ fetchImpl, contractId }) {
  if (!isContractId(contractId)) throw new HealthError('invalid_contract');
  let response;
  try {
    response = await fetchImpl(SOROBAN_RPC_TESTNET, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'getLedgerEntries', params: { keys: [instanceKey(contractId)] } }),
      redirect: 'error',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    throw new HealthError('unavailable');
  }
  if (!response.ok) throw new HealthError('unavailable');
  let body;
  try { body = await response.json(); } catch { throw new HealthError('malformed'); }
  const result = body?.result;
  if (!result || result.error) throw new HealthError('malformed');
  const entries = result.entries;
  if (entries === null || entries === undefined || (Array.isArray(entries) && entries.length === 0)) return null;
  if (!Array.isArray(entries) || entries.length !== 1) throw new HealthError('malformed');
  try {
    const executable = xdr.LedgerEntryData.fromXDR(String(entries[0].xdr), 'base64').contractData().val().instance().executable();
    if (executable.switch().name !== 'contractExecutableWasm') throw new Error('not_wasm');
    return Buffer.from(executable.wasmHash()).toString('hex');
  } catch {
    throw new HealthError('malformed');
  }
}

/**
 * Compares the configured factories with the network.
 * status: 'ok' (at least one factory exists and runs an allowed WASM), 'stale' (none does: refresh the allowlist),
 * 'unknown' (RPC unreachable; never raised as stale so a flaky RPC does not cause false alarms).
 */
export async function checkEscrowHealth({ config, fetchImpl }) {
  const factories = config.factories;
  const wasmChecked = config.wasmHashes.length > 0;
  const results = await Promise.allSettled(factories.map(contractId => readContractWasmHash({ fetchImpl, contractId })));
  const base = { factories: factories.length, wasmChecked };
  if (results.some(r => r.status === 'rejected' && r.reason?.kind !== 'invalid_contract')) {
    return { ok: false, status: 'unknown', ...base, factoriesOk: 0 };
  }
  const factoriesOk = results.filter(r => r.status === 'fulfilled' && r.value !== null
    && (!wasmChecked || config.wasmHashes.includes(r.value))).length;
  const ok = factoriesOk > 0;
  return { ok, status: ok ? 'ok' : 'stale', ...base, factoriesOk };
}
