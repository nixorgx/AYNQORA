import test from 'node:test';
import assert from 'node:assert/strict';
import { TRANSLATION_ENTRIES, i18n } from '../src/locale.js';
import { PRICING_MESSAGES } from '../src/pricing.js';
import { shorten } from '../src/utils.js';
import { deriveOnboarding } from '../src/onboarding.js';
import { onboardingPanel, onboardingReopenButton } from '../src/onboarding-view.js';
import { posEntry, posWaiting, posPaid } from '../src/pos-view.js';

const KEYS = new Set(TRANSLATION_ENTRIES.map(([es]) => es));
const ADDRESS = `G${'A'.repeat(55)}`;
// Values injected at runtime (amounts, codes, memos), never user-facing copy.
const DYNAMIC = new Set([shorten(ADDRESS, 8, 6), 'AYNQORA', 'XLM', 'USDC', 'USD', 'BOB', '0', '12.5', '12,50', 'AQ123', 'cccccccc…cccccc', '.', '+', '–']);

function visibleStrings(html) {
  const found = new Set();
  for (const match of html.matchAll(/>([^<>]+)</g)) found.add(match[1].trim());
  for (const match of html.matchAll(/\s(?:aria-label|placeholder|title|alt)="([^"]+)"/g)) found.add(match[1].trim());
  return [...found].filter(text => text && /\p{L}{2}/u.test(text) && !DYNAMIC.has(text));
}
function untranslated(html) {
  return visibleStrings(html).filter(text => !KEYS.has(text) && i18n(text, 'en') === text);
}

const baseCtx = { demo: false, account: ADDRESS, refreshing: false };
const scenarios = {
  'wallet not linked': { derived: deriveOnboarding({ usdcAvailable: true }), ...baseCtx, account: '' },
  'needs verification': { derived: deriveOnboarding({ account: ADDRESS, usdcAvailable: true }), ...baseCtx, ownershipError: 'No se pudo verificar la billetera.' },
  'account step private': { derived: deriveOnboarding({ account: ADDRESS, walletVerified: true, usdcAvailable: true }), ...baseCtx },
  'account step explore': { derived: deriveOnboarding({ demo: true, account: ADDRESS, usdcAvailable: true }), ...baseCtx, demo: true },
  'usdc pending': { derived: deriveOnboarding({ account: ADDRESS, walletVerified: true, accountActive: true, usdcAvailable: true }), ...baseCtx, trustlineBusy: true },
  'charge step': { derived: deriveOnboarding({ account: ADDRESS, walletVerified: true, accountActive: true, usdcAvailable: true, usdcEnabled: true }), ...baseCtx },
  'charge done': { derived: deriveOnboarding({ account: ADDRESS, walletVerified: true, accountActive: true, usdcAvailable: true, usdcEnabled: true, hasCharge: true }), ...baseCtx },
};

test('every visible text of the onboarding guide has translations', () => {
  for (const [name, input] of Object.entries(scenarios)) {
    assert.deepEqual(untranslated(onboardingPanel({ mode: 'steps', ...input })), [], name);
  }
  assert.deepEqual(untranslated(onboardingPanel({ mode: 'done', ...scenarios['charge done'] })), []);
  assert.deepEqual(untranslated(onboardingReopenButton()), []);
});

test('the progress counter is translated through its template', () => {
  assert.equal(i18n('1 de 3 pasos', 'en'), '1 of 3 steps');
  assert.equal(i18n('2 de 3 pasos', 'fr'), '2 sur 3 étapes');
});

test('every visible text of the point of sale has translations', () => {
  const assetOptions = [{ key: 'XLM:', code: 'XLM' }, { key: `USDC:${ADDRESS}`, code: 'USDC' }];
  for (const blocked of ['', 'wallet', 'verify']) {
    for (const pricingDown of [false, true]) {
      const html = posEntry({ blocked, inactive: !blocked, amount: '12.5', assetOptions, pricingDown, pricingMessage: PRICING_MESSAGES.unavailable, canGenerate: true });
      assert.deepEqual(untranslated(html), [], `${blocked}/${pricingDown}`);
    }
  }
  assert.deepEqual(untranslated(posEntry({ assetOptions, busy: true })), []);
  const waiting = { amountText: '12,50', assetCode: 'XLM', memo: 'AQ123', uri: 'web+stellar:pay?x=1', requestId: 'r1' };
  assert.deepEqual(untranslated(posWaiting(waiting)), []);
  assert.deepEqual(untranslated(posWaiting({ ...waiting, checking: true, helpOpen: true })), []);
  assert.deepEqual(untranslated(posPaid({ amountText: '12,50', assetCode: 'XLM', explorerHref: 'https://x.test/tx', hashLabel: 'cccccccc…cccccc' })), []);
});

test('the point of sale uses "Referencia" and "cuenta" wording instead of memo and G... address', () => {
  const waiting = posWaiting({ amountText: '1', assetCode: 'XLM', memo: 'AQ123', uri: 'u', requestId: 'r' });
  assert.match(waiting, /Referencia/);
  assert.doesNotMatch(waiting, /memo/i);
  const guide = onboardingPanel({ mode: 'steps', ...scenarios['needs verification'] });
  assert.match(guide, /Cuenta vinculada/);
  assert.doesNotMatch(guide, /direcci[oó]n/i);
});
