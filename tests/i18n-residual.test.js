import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { TRANSLATION_ENTRIES, LOCALES, i18n } from '../src/locale.js';
import { renderPayView } from '../src/pay.js';
import { PRICING_MESSAGES } from '../src/pricing.js';

const KEYS = new Set(TRANSLATION_ENTRIES.map(([es]) => es));
const TRANSLATED = LOCALES.filter(locale => locale !== 'es');
const ADDRESS = `G${'A'.repeat(55)}`;
// Spanish-only words that must never reach an en/pt/fr screen. Words that also exist in
// Portuguese or French (Verificar, Enviar, Copiar, Cancelada, Destino...) are not listed.
const SPANISH_WORDS = /\b(Solicitud(es)?|billetera|Guía|Cuenta|Vincula|Inicia|Cargando|Pendiente|Reintentar|Pulsa|Comprueba|Debes|Vence en|Pagado|Pagada)\b/;
// Values injected at runtime (amounts, codes, memos), never user-facing copy.
const DYNAMIC = new Set(['12.50', '12,50', 'XLM', 'USDC', 'AQ123', 'Café Andino', 'Pedido 42', 'Error de red', '—', '&mdash;']);
const isData = text => /^G.{7}….{6}$/u.test(text) || /^[A-Za-z.]{3,4}\.? ?\d{1,2}|\d{1,2}:\d{2}|\d{1,2} (de|déc\.|dez\.)/u.test(text) || /^[\d.,]+$/.test(text);

function visibleStrings(html) {
  const found = new Set();
  for (const match of html.matchAll(/>([^<>]+)</g)) found.add(match[1].trim());
  for (const match of html.matchAll(/\s(?:aria-label|placeholder|title|alt)="([^"]+)"/g)) found.add(match[1].trim());
  return [...found].filter(text => text && /\p{L}{2}/u.test(text) && !DYNAMIC.has(text) && !isData(text));
}
const untranslated = html => visibleStrings(html).filter(text => !KEYS.has(text) && i18n(text, 'en') === text);

const request = (over = {}) => ({
  businessName: 'Café Andino', amount: '12.5', assetCode: 'XLM', assetIssuer: '', memo: 'AQ123', concept: 'Pedido 42',
  status: 'pending', expiresAt: '2099-01-01T00:00:00.000Z', address: ADDRESS, network: 'testnet', walletVerified: true, ...over,
});
const pay = (over = {}) => renderPayView({ phase: 'ready', request: request(), now: Date.parse('2026-12-10T12:00:00Z'), ...over });

test('every visible text of the payment request page has translations in every phase', () => {
  const scenarios = {
    loading: { phase: 'loading' },
    invalid: { phase: 'invalid' },
    unconfigured: { phase: 'unconfigured' },
    error: { phase: 'error' },
    notfound: { phase: 'notfound', request: null },
    pending: {},
    'pending unverified': { request: request({ walletVerified: false }) },
    'pending busy': { busy: true },
    'pending detected': { detected: { hash: 'a'.repeat(64) } },
    'pending watch error': { watchError: true },
    'pending with error': { error: 'Error de red' },
    paid: { request: request({ status: 'paid' }) },
    expired: { request: request({ expiresAt: '2020-01-01T00:00:00.000Z' }) },
    cancelled: { request: request({ status: 'cancelled' }) },
  };
  const problems = [];
  for (const locale of TRANSLATED) {
    for (const [name, over] of Object.entries(scenarios)) {
      for (const text of untranslated(pay({ locale, ...over }))) problems.push(`${locale}/${name}: ${text}`);
    }
  }
  assert.deepEqual([...new Set(problems)], []);
});

test('the pricing messages are translated', () => {
  const problems = [];
  for (const locale of TRANSLATED) {
    for (const message of Object.values(PRICING_MESSAGES)) {
      if (i18n(message, locale) === message) problems.push(`${locale}: ${message}`);
    }
  }
  assert.deepEqual(problems, []);
});

test('translated copy never keeps common Spanish words', () => {
  const leaks = [];
  for (const locale of TRANSLATED) {
    for (const [es] of TRANSLATION_ENTRIES) {
      const text = i18n(es, locale);
      if (SPANISH_WORDS.test(text)) leaks.push(`${locale}: ${text}`);
    }
  }
  assert.deepEqual(leaks, []);
});

test('translation keys are unique', () => {
  const seen = new Set();
  const duplicates = [];
  for (const [es] of TRANSLATION_ENTRIES) {
    if (seen.has(es)) duplicates.push(es);
    seen.add(es);
  }
  assert.deepEqual(duplicates, []);
});

test('every Spanish server message that reaches the user through err.message has a translation', () => {
  const apiDir = new URL('../api/', import.meta.url);
  const missing = [];
  for (const file of readdirSync(apiDir).filter(name => name.endsWith('.js'))) {
    const source = readFileSync(new URL(file, apiDir), 'utf8');
    for (const [, text] of source.matchAll(/'([A-ZÁÉÍÓÚÑ][^'\\\n]{12,})'/g)) {
      if (!/\b(no|de|la|el|para|una|un|que|vuelve|intenta|Inicia|Solicita|pudo|es)\b/.test(text)) continue;
      if (!KEYS.has(text)) missing.push(`${file}: ${text}`);
    }
  }
  assert.deepEqual(missing, []);
});
