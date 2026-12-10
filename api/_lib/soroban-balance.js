// Reads the USDC balance of an escrow contract directly from Soroban RPC (Testnet), without trusting Trustless Work:
// simulates `balance(contract)` on the USDC Stellar Asset Contract derived from the configured issuer.
// JSON-RPC method simulateTransaction: https://developers.stellar.org/docs/data/apis/rpc/api-reference/methods/simulateTransaction
// fetch is injectable; timeout and redirect: 'error' as every other upstream call.
import { Account, Address, Contract, Networks, TransactionBuilder, scValToBigInt, xdr } from '@stellar/stellar-sdk';
import { isContractId } from './escrow-rules.js';

export const SOROBAN_RPC_TESTNET = 'https://soroban-testnet.stellar.org';
const TIMEOUT_MS = 8000;

export class BalanceError extends Error {
  constructor(kind) { super('soroban_' + kind); this.kind = kind; }
}

/** Builds the read-only simulation. The source only needs to be a valid G... key (it is never signed or submitted). */
export function buildBalanceSimulation(usdcContract, escrowContract, source) {
  const tx = new TransactionBuilder(new Account(source, '0'), { fee: '100', networkPassphrase: Networks.TESTNET })
    .addOperation(new Contract(usdcContract).call('balance', Address.fromString(escrowContract).toScVal()))
    .setTimeout(30)
    .build();
  return tx.toXDR();
}

/** Returns the balance in stroops (BigInt). Throws BalanceError on any upstream or shape problem. */
export async function readUsdcBalance({ fetchImpl, usdcContract, escrowContract, source }) {
  if (!isContractId(escrowContract) || !isContractId(usdcContract)) throw new BalanceError('invalid_contract');
  let response;
  try {
    response = await fetchImpl(SOROBAN_RPC_TESTNET, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0', id: 1, method: 'simulateTransaction',
        params: { transaction: buildBalanceSimulation(usdcContract, escrowContract, source) },
      }),
      redirect: 'error',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    throw new BalanceError('unavailable');
  }
  if (!response.ok) throw new BalanceError('unavailable');
  let body;
  try { body = await response.json(); } catch { throw new BalanceError('malformed'); }
  const result = body?.result;
  if (!result || result.error || !Array.isArray(result.results) || result.results.length !== 1) throw new BalanceError('malformed');
  try {
    const value = scValToBigInt(xdr.ScVal.fromXDR(String(result.results[0].xdr), 'base64'));
    if (value < 0n) throw new Error('negative');
    return value;
  } catch {
    throw new BalanceError('malformed');
  }
}
