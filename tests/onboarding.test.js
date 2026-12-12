import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ONBOARDING_STEP_IDS, onboardingScope, onboardingStorageKey, loadOnboarding, saveOnboarding,
  deriveOnboarding, planOnboarding,
} from '../src/onboarding.js';

const ADDRESS = `G${'A'.repeat(55)}`;
function makeStorage(initial = {}) {
  const values = new Map(Object.entries(initial));
  return { getItem: key => (values.has(key) ? values.get(key) : null), setItem: (key, value) => values.set(key, String(value)), values };
}
const ready = { account: ADDRESS, walletVerified: true, accountActive: true, usdcAvailable: true, usdcEnabled: true, hasCharge: false };
const statuses = derived => derived.steps.map(step => `${step.id}:${step.status}`);

test('a visitor without a wallet starts at step 1 and later steps are not enabled', () => {
  const derived = deriveOnboarding({ usdcAvailable: true });
  assert.deepEqual(statuses(derived), ['wallet:current', 'account:todo', 'charge:todo']);
  assert.equal(derived.current, 'wallet');
  assert.equal(derived.doneCount, 0);
  assert.equal(derived.total, ONBOARDING_STEP_IDS.length);
  assert.equal(derived.steps[1].enabled, false);
  assert.equal(derived.steps[2].enabled, false);
});

test('a linked but unverified wallet keeps step 1 open in the private panel', () => {
  const derived = deriveOnboarding({ account: ADDRESS, walletVerified: false });
  assert.equal(derived.steps[0].status, 'current');
  assert.equal(derived.steps[0].linked, true);
  assert.equal(derived.steps[0].verified, false);
  assert.equal(derived.steps[0].needsVerification, true);
  assert.equal(derived.steps[1].enabled, false);
});

test('explore mode never requires ownership verification', () => {
  const derived = deriveOnboarding({ demo: true, account: ADDRESS, walletVerified: false });
  assert.equal(derived.steps[0].status, 'done');
  assert.equal(derived.steps[0].needsVerification, false);
  assert.equal(derived.current, 'account');
  assert.equal(derived.steps[1].enabled, true);
});

test('step 2 needs an active account and, when configured, an enabled USDC trustline', () => {
  const base = { account: ADDRESS, walletVerified: true, usdcAvailable: true };
  assert.equal(deriveOnboarding({ ...base }).steps[1].status, 'current');
  const activeOnly = deriveOnboarding({ ...base, accountActive: true });
  assert.equal(activeOnly.steps[1].status, 'current');
  assert.equal(activeOnly.steps[1].active, true);
  assert.equal(activeOnly.steps[2].enabled, true);
  assert.equal(deriveOnboarding({ ...base, accountActive: true, usdcEnabled: true }).steps[1].status, 'done');
  assert.equal(deriveOnboarding({ ...base, accountActive: true, usdcAvailable: false }).steps[1].status, 'done');
});

test('step 3 follows the existence of a charge and the whole guide completes', () => {
  assert.equal(deriveOnboarding(ready).current, 'charge');
  const finished = deriveOnboarding({ ...ready, hasCharge: true });
  assert.deepEqual(statuses(finished), ['wallet:done', 'account:done', 'charge:done']);
  assert.equal(finished.complete, true);
  assert.equal(finished.current, null);
});

test('state regresses when the real account state does: unlinking resets everything', () => {
  const derived = deriveOnboarding({ ...ready, hasCharge: true, account: '' });
  assert.deepEqual(statuses(derived), ['wallet:current', 'account:todo', 'charge:todo']);
});

test('scope is per user, shared for explore, and empty without identity', () => {
  assert.equal(onboardingScope({ demo: true, userId: 'abc' }), 'explore');
  assert.equal(onboardingScope({ userId: 'abc-123' }), 'user:abc-123');
  assert.equal(onboardingScope({ userId: '' }), '');
  assert.equal(onboardingScope({ userId: 'a/b c:d' }), 'user:abcd');
  assert.match(onboardingStorageKey('user:abc'), /^aynqora\.onboarding\.v1:user:abc$/);
});

test('persistence is isolated per scope and tolerates corrupt or blocked storage', () => {
  const storage = makeStorage();
  assert.deepEqual(loadOnboarding('user:1', storage), { dismissed: false, completed: false });
  saveOnboarding('user:1', { dismissed: true }, storage);
  assert.equal(loadOnboarding('user:1', storage).dismissed, true);
  assert.equal(loadOnboarding('user:2', storage).dismissed, false);
  assert.equal(loadOnboarding('explore', storage).dismissed, false);
  saveOnboarding('user:1', { completed: true }, storage);
  assert.deepEqual(loadOnboarding('user:1', storage), { dismissed: true, completed: true });
  assert.deepEqual(saveOnboarding('user:1', { dismissed: false }, storage), { dismissed: false, completed: true });

  const corrupt = makeStorage({ [onboardingStorageKey('user:9')]: '{not json' });
  assert.deepEqual(loadOnboarding('user:9', corrupt), { dismissed: false, completed: false });
  const blocked = { getItem() { throw new Error('blocked'); }, setItem() { throw new Error('blocked'); } };
  assert.deepEqual(loadOnboarding('user:1', blocked), { dismissed: false, completed: false });
  assert.deepEqual(saveOnboarding('user:1', { dismissed: true }, blocked), { dismissed: true, completed: false });
  const before = storage.values.size;
  assert.deepEqual(saveOnboarding('', { dismissed: true }, storage), { dismissed: true, completed: false });
  assert.equal(storage.values.size, before);
});

test('plan: stays hidden while data loads and never decides anything yet', () => {
  const derived = deriveOnboarding({});
  assert.deepEqual(planOnboarding({ derived, loading: true }), { visible: false, mode: 'steps', persist: null });
});

test('plan: an incomplete guide is open by default and respects "skip"', () => {
  const derived = deriveOnboarding({ usdcAvailable: true });
  assert.deepEqual(planOnboarding({ derived, stored: { dismissed: false, completed: false } }), { visible: true, mode: 'steps', persist: null });
  assert.equal(planOnboarding({ derived, stored: { dismissed: true, completed: false } }).visible, false);
  assert.equal(planOnboarding({ derived, stored: { dismissed: true, completed: false }, review: true }).visible, true);
});

test('plan: a user who arrives with everything done is completed silently; finishing in session celebrates', () => {
  const derived = deriveOnboarding({ ...ready, hasCharge: true });
  const silent = planOnboarding({ derived, stored: { dismissed: false, completed: false }, seenIncomplete: false });
  assert.equal(silent.visible, false);
  assert.deepEqual(silent.persist, { completed: true });
  const celebrate = planOnboarding({ derived, stored: { dismissed: false, completed: false }, seenIncomplete: true });
  assert.deepEqual(celebrate, { visible: true, mode: 'done', persist: null });
  assert.equal(planOnboarding({ derived, stored: { dismissed: false, completed: true }, seenIncomplete: true }).visible, false);
  assert.equal(planOnboarding({ derived, stored: { dismissed: false, completed: true }, review: true }).mode, 'done');
});
