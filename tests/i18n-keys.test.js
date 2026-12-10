import test from 'node:test';
import assert from 'node:assert/strict';
import { TRANSLATION_ENTRIES, LOCALES, i18n } from '../src/locale.js';

const TRANSLATED_LOCALES = LOCALES.filter((locale) => locale !== 'es');

test('every translation key has a non-empty text for each of the four locales', () => {
  assert.ok(TRANSLATION_ENTRIES.length > 0);
  const problems = [];
  TRANSLATION_ENTRIES.forEach(([es, en, pt, fr], index) => {
    if (typeof es !== 'string' || !es.trim()) problems.push(`entry ${index}: empty Spanish key`);
    [['en', en], ['pt', pt], ['fr', fr]].forEach(([locale, text]) => {
      if (typeof text !== 'string' || !text.trim()) problems.push(`"${es}": missing or empty ${locale}`);
    });
  });
  assert.deepEqual(problems, []);
});

test('every key translates to a non-empty text in each non-default locale and keeps es unchanged', () => {
  for (const [es] of TRANSLATION_ENTRIES) {
    for (const locale of TRANSLATED_LOCALES) {
      const translated = i18n(es, locale);
      assert.ok(translated && translated.trim(), `"${es}" has no ${locale} text`);
    }
    assert.equal(i18n(es, 'es'), es);
  }
});

test('translates the Horizon and wallet error messages added for the non-UI modules', () => {
  assert.equal(i18n('Solo se verifican pagos XLM en Testnet.', 'en'), 'Only XLM payments on Testnet can be verified.');
  assert.equal(
    i18n('La cuenta de destino no está activa. Para crearla debes enviar al menos 1 XLM.', 'fr'),
    'Le compte de destination n’est pas actif. Pour le créer, envoyez au moins 1 XLM.',
  );
  assert.equal(i18n('Inicia sesion antes de solicitar XLM de Testnet.', 'pt'), 'Entre antes de solicitar XLM da Testnet.');
});

test('template keys fill {0} and {1} placeholders with runtime values', () => {
  assert.equal(i18n('No se pudo consultar Stellar (503).', 'en'), 'Could not query Stellar (503).');
  assert.equal(i18n('No se pudo consultar Mainnet (404).', 'fr'), 'Impossible d’interroger Mainnet (404).');
  assert.equal(
    i18n('El saldo disponible es insuficiente. Puedes enviar hasta 12.5 XLM; el resto es la reserva mínima de la cuenta y la comisión de red.', 'en'),
    'The available balance is insufficient. You can send up to 12.5 XLM; the rest is the account minimum reserve and the network fee.',
  );
  assert.equal(i18n('La red rechazó la transacción (tx_bad_seq).', 'pt'), 'A rede rejeitou a transação (tx_bad_seq).');
});

test('template matching escapes regex characters and does not match partial phrases', () => {
  assert.equal(i18n('No se pudo consultar Stellar (a+b).', 'en'), 'Could not query Stellar (a+b).');
  assert.equal(i18n('No se pudo consultar Stellar (503). Extra.', 'en'), 'No se pudo consultar Stellar (503). Extra.');
});

test('unknown phrases and the default locale are returned unchanged', () => {
  assert.equal(i18n('Texto que no existe', 'en'), 'Texto que no existe');
  assert.equal(i18n('No se pudo consultar Stellar (503).', 'es'), 'No se pudo consultar Stellar (503).');
});
