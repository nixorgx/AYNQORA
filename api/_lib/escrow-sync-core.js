// Server-side reconciliation of one escrow with the chain. The status is decided ONLY here:
// - draft: walks ALL submitted deploy intents; the first predicted contract that exists on-chain and passes
//   validateOnchainEscrow (payer = intent signer, and = expected payer when the merchant fixed one) is linked
//   -> awaiting_funding, storing the platform/admin/resolver roles used.
// - linked: re-validates the contract on every sync against the roles stored in the row. Any mismatch -> tampered.
//   Balance is read from Soroban RPC (USDC SAC balance of the contract), not from Trustless Work; "funded"
//   additionally needs a fund transaction of this escrow verified on Horizon (payer -> contract, exact amount).
// The transition itself is applied atomically by the RPC ayn_escrow_apply_sync (which re-checks the state machine).
import {
  TERMINAL_STATUSES, decimalToStroops, deriveStatus, disputeReasonOf, isContractId, isTransitionAllowed,
  rowRoles, securityLog, snapshotOf, stroopsToDecimal, validateOnchainEscrow,
} from './escrow-rules.js';

async function readCandidate(tw, contractId) {
  try {
    return await tw.getEscrow(contractId);
  } catch (error) {
    if (error?.kind === 'rejected' || error?.kind === 'malformed') return null; // not deployed / not indexed yet
    throw error;
  }
}

async function confirmFunding(row, config, store) {
  if (await store.hasConfirmedFund(row.id)) return true;
  const intents = await store.listSubmittedIntents(row.id, 'fund');
  const amountStroops = decimalToStroops(row.amount_text ?? row.amount);
  for (const intent of intents) {
    if (intent.signer !== row.payer_address) continue;
    const valid = await store.isFundTxValid(intent.tx_hash, {
      payer: row.payer_address, contractId: row.contract_id, issuer: config.issuer, amountStroops,
    });
    if (valid) {
      await store.recordEvent({ escrow_id: row.id, action: 'fund', actor_address: intent.signer, tx_hash: intent.tx_hash, confirmed: true });
      return true;
    }
  }
  return false;
}

async function apply(store, row, next, fields) {
  if (!isTransitionAllowed(row.status, next)) return { status: row.status, changed: false, blocked: true };
  const applied = await store.applySync({
    p_id: row.id,
    p_expected_status: row.status,
    p_new_status: next,
    p_contract_id: fields.contractId ?? row.contract_id ?? null,
    p_payer_address: fields.payerAddress ?? row.payer_address ?? null,
    p_payer_user_id: fields.payerUserId ?? row.payer_user_id ?? null,
    p_snapshot: fields.snapshot ?? null,
    p_dispute_reason: fields.disputeReason ?? null,
    p_funded_amount: fields.fundedAmount ?? null,
    p_platform_address: fields.roles?.platform ?? null,
    p_admin_address: fields.roles?.admin ?? null,
    p_resolver_address: fields.roles?.resolver ?? null,
  });
  // false = a concurrent sync already moved the row; the caller re-reads on the next poll.
  return { status: applied ? next : row.status, changed: applied && next !== row.status, conflict: !applied };
}

/** Marks a linked escrow as tampered (event + notification to both parties happen in the RPC). */
export async function markTampered(store, row, reason) {
  securityLog('tampered', { escrowId: row.id, reason });
  return apply(store, row, 'tampered', { snapshot: { invalid: reason } });
}

/**
 * H2: re-reads the linked contract right before building or submitting a transaction.
 * Returns { ok: true, onchain } or { ok: false } after marking the escrow as tampered.
 */
export async function revalidateLinked({ row, config, tw, store }) {
  if (!isContractId(row.contract_id) || !row.payer_address) {
    return { ok: false, result: await markTampered(store, row, 'missing_link') };
  }
  const onchain = await tw.getEscrow(row.contract_id);
  const check = validateOnchainEscrow(onchain, { row, config, contractId: row.contract_id, payer: row.payer_address });
  if (!check.ok) return { ok: false, result: await markTampered(store, row, check.reason) };
  return { ok: true, onchain };
}

async function linkDeployedContract({ row, config, tw, store }) {
  const intents = await store.listSubmittedIntents(row.id, 'deploy');
  for (const intent of intents) {
    const contractId = intent.predicted_contract_id;
    if (!isContractId(contractId)) continue;
    if (row.expected_payer_address && intent.signer !== row.expected_payer_address) continue;
    const onchain = await readCandidate(tw, contractId);
    if (!onchain) continue;
    if (!validateOnchainEscrow(onchain, { row, config, contractId, payer: intent.signer }).ok) continue;
    return apply(store, row, 'awaiting_funding', {
      contractId, payerAddress: intent.signer, payerUserId: intent.user_id, snapshot: snapshotOf(onchain, null),
      roles: rowRoles(row, config),
    });
  }
  return { status: row.status, changed: false };
}

/**
 * Returns { status, changed, blocked?, conflict? }. Throws TwError/StoreError/BalanceError on upstream failure.
 * deps.readBalance(contractId) -> BigInt stroops (Soroban RPC).
 */
export async function syncEscrow({ row, config, tw, store, readBalance }) {
  if (TERMINAL_STATUSES.includes(row.status)) return { status: row.status, changed: false };
  if (row.status === 'draft') return linkDeployedContract({ row, config, tw, store });
  const check = await revalidateLinked({ row, config, tw, store });
  if (!check.ok) return check.result;
  const { onchain } = check;

  const balance = await readBalance(row.contract_id);
  const amount = decimalToStroops(row.amount_text ?? row.amount);
  const fundConfirmed = balance >= amount ? await confirmFunding(row, config, store) : false;
  const next = deriveStatus({ onchain, balance, amount, fundConfirmed });
  return apply(store, row, next, {
    snapshot: snapshotOf(onchain, balance),
    disputeReason: disputeReasonOf(onchain),
    fundedAmount: stroopsToDecimal(balance),
  });
}
