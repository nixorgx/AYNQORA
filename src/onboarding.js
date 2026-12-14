// First-run guide: pure logic. The state of every step is derived from the real account state
// (linked wallet, verified ownership, active Testnet account, USDC trustline, existing charges).
// Only user choices (skipped / closed) are persisted, under a per-user namespaced localStorage key.

export const ONBOARDING_STEP_IDS = Object.freeze(['wallet', 'account', 'charge']);
export const ONBOARDING_EXPLORE_SCOPE = 'explore';
const STORAGE_PREFIX = 'aynqora.onboarding.v1:';
const MAX_SCOPE_LENGTH = 80;

/** Storage scope: one per signed-in user, one shared by the public explore mode. Empty when there is none. */
export function onboardingScope({ demo = false, userId = '' } = {}) {
  if (demo) return ONBOARDING_EXPLORE_SCOPE;
  const id = String(userId || '').replace(/[^A-Za-z0-9_.@-]/g, '').slice(0, MAX_SCOPE_LENGTH);
  return id ? `user:${id}` : '';
}

export const onboardingStorageKey = scope => `${STORAGE_PREFIX}${scope}`;

const emptyStored = () => ({ dismissed: false, completed: false });

export function loadOnboarding(scope, storage = globalThis.localStorage) {
  if (!scope) return emptyStored();
  try {
    const parsed = JSON.parse(storage?.getItem(onboardingStorageKey(scope)) || 'null');
    return { dismissed: parsed?.dismissed === true, completed: parsed?.completed === true };
  } catch {
    return emptyStored();
  }
}

/** Merges a patch into the stored choices and returns the new value (never throws: storage may be blocked). */
export function saveOnboarding(scope, patch, storage = globalThis.localStorage) {
  const next = { ...loadOnboarding(scope, storage), ...patch };
  const clean = { dismissed: next.dismissed === true, completed: next.completed === true };
  if (!scope) return clean;
  try { storage?.setItem(onboardingStorageKey(scope), JSON.stringify(clean)); } catch { /* quota or blocked storage */ }
  return clean;
}

/**
 * Derives every step from the observed account state.
 * `usdcAvailable` is false when the USDC issuer is not configured: the step then needs only an active account.
 */
export function deriveOnboarding({
  demo = false, account = '', walletVerified = false, accountActive = false,
  usdcAvailable = false, usdcEnabled = false, hasCharge = false,
} = {}) {
  const linked = Boolean(account);
  const needsVerification = !demo;
  const verified = demo || Boolean(walletVerified);
  const walletDone = linked && verified;
  const usdcReady = !usdcAvailable || Boolean(usdcEnabled);
  const accountDone = linked && Boolean(accountActive) && usdcReady;
  const chargeDone = linked && Boolean(hasCharge);
  const done = { wallet: walletDone, account: accountDone, charge: chargeDone };
  const current = ONBOARDING_STEP_IDS.find(id => !done[id]) || null;
  const status = id => (done[id] ? 'done' : id === current ? 'current' : 'todo');
  const steps = [
    { id: 'wallet', status: status('wallet'), enabled: true, linked, verified, needsVerification },
    {
      id: 'account', status: status('account'), enabled: walletDone,
      active: linked && Boolean(accountActive), usdcAvailable: Boolean(usdcAvailable), usdcEnabled: Boolean(usdcEnabled),
    },
    { id: 'charge', status: status('charge'), enabled: walletDone && Boolean(accountActive) },
  ];
  const doneCount = steps.filter(step => step.status === 'done').length;
  return { steps, current, doneCount, total: steps.length, complete: doneCount === steps.length };
}

/**
 * Decides whether the guide is shown, in which mode, and whether a choice must be persisted.
 * - `loading`: account data is not settled yet; show nothing and decide nothing (avoids flashes).
 * - `review`: the user reopened the guide on purpose; it stays visible until closed.
 * - `seenIncomplete`: the guide was observed incomplete in this session, so finishing it earns the "all set" panel.
 *   Someone who arrives with everything already done (another device) is marked as completed silently.
 */
export function planOnboarding({ stored = emptyStored(), derived, loading = false, seenIncomplete = false, review = false }) {
  const hidden = { visible: false, mode: 'steps', persist: null };
  if (loading || !derived) return hidden;
  const mode = derived.complete ? 'done' : 'steps';
  if (review) return { visible: true, mode, persist: null };
  if (derived.complete) {
    if (stored.completed) return hidden;
    return seenIncomplete ? { visible: true, mode: 'done', persist: null } : { ...hidden, persist: { completed: true } };
  }
  if (stored.dismissed) return hidden;
  return { visible: true, mode: 'steps', persist: null };
}
