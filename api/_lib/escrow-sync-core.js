// Server-side reconciliation of one escrow with the chain. The status is decided ONLY here:
// - draft: looks for submitted deploy intents; the first predicted contract that exists on-chain and passes
//   validateOnchainEscrow (payer = intent signer) is linked -> awaiting_funding.
// - linked: re-validates the contract on every sync (roles, amount, asset, fee, engagementId). Any mismatch -> tampered.
//   Balance comes from the on-chain balances endpoint; "funded" additionally needs a fund transaction of this
//   escrow confirmed successful on Horizon Testnet (source = payer).
// The transition itself is applied atomically by the RPC ayn_escrow_apply_sync (which re-checks the state machine).
import {
  TERMINAL_STATUSES, decimalToStroops, deriveStatus, disputeReasonOf, isContractId, isTransitionAllowed,
  snapshotOf, stroopsToDecimal, validateOnchainEscrow,
} from './escrow-rules.js';

async function readCandidate(tw, contractId) {
  try {
    return await tw.getEscrow(contractId);
  } catch (error) {
    if (error?.kind === 'rejected' || error?.kind === 'malformed') return null; // not deployed / not indexed yet
    throw error;
  }
}

async function confirmFunding(row, store) {
  if (await store.hasConfirmedFund(row.id)) return true;
  const intents = await store.listSubmittedIntents(row.id, 'fund');
  for (const intent of intents) {
    if (intent.signer !== row.payer_address) continue;
    if (await store.isTxSuccessful(intent.tx_hash, row.payer_address)) {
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
  });
  // false = a concurrent sync already moved the row; the caller re-reads on the next poll.
  return { status: applied ? next : row.status, changed: applied && next !== row.status, conflict: !applied };
}

async function linkDeployedContract({ row, config, tw, store }) {
  const intents = await store.listSubmittedIntents(row.id, 'deploy');
  for (const intent of intents) {
    const contractId = intent.predicted_contract_id;
    if (!isContractId(contractId)) continue;
    const onchain = await readCandidate(tw, contractId);
    if (!onchain) continue;
    if (!validateOnchainEscrow(onchain, { row, config, contractId, payer: intent.signer }).ok) continue;
    return apply(store, row, 'awaiting_funding', {
      contractId, payerAddress: intent.signer, payerUserId: intent.user_id, snapshot: snapshotOf(onchain, null),
    });
  }
  return { status: row.status, changed: false };
}

/** Returns { status, changed, blocked?, conflict? }. Throws TwError/StoreError on upstream failure. */
export async function syncEscrow({ row, config, tw, store }) {
  if (TERMINAL_STATUSES.includes(row.status)) return { status: row.status, changed: false };
  if (row.status === 'draft') return linkDeployedContract({ row, config, tw, store });
  if (!isContractId(row.contract_id) || !row.payer_address) return apply(store, row, 'tampered', {});

  const onchain = await tw.getEscrow(row.contract_id);
  const check = validateOnchainEscrow(onchain, { row, config, contractId: row.contract_id, payer: row.payer_address });
  if (!check.ok) return apply(store, row, 'tampered', { snapshot: { invalid: check.reason } });

  const balance = await tw.getBalance(row.contract_id);
  const amount = decimalToStroops(row.amount_text ?? row.amount);
  const fundConfirmed = balance >= amount ? await confirmFunding(row, store) : false;
  const next = deriveStatus({ onchain, balance, amount, fundConfirmed });
  return apply(store, row, next, {
    snapshot: snapshotOf(onchain, balance),
    disputeReason: disputeReasonOf(onchain),
    fundedAmount: stroopsToDecimal(balance),
  });
}
