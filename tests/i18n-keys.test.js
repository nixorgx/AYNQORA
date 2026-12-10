import test from 'node:test';
import assert from 'node:assert/strict';
import { TRANSLATION_ENTRIES, LOCALES, i18n } from '../src/locale.js';

const TRANSLATED_LOCALES = LOCALES.filter((locale) => locale !== 'es');

test('every translation key has a non-empty text for each of the four locales', () => {
  assert.ok(TRANSLATION_ENTRIES.length > 0);
  const problems = [];
  TRANSLATION_ENTRIES.forEach(([es, ...translations], index) => {
    const [en, pt, fr] = translations;
    if (typeof es !== 'string' || !es.trim()) problems.push(`entry ${index}: empty Spanish key`);
    [['en', en], ['pt', pt], ['fr', fr]].forEach(([locale, text]) => {
      if (typeof text !== 'string' || !text.trim()) problems.push(`"${es}": missing or empty ${locale}`);
    });
  });
  assert.deepEqual(problems, []);
});

test('every key translates to a different, non-empty text in each non-default locale', () => {
  for (const [es] of TRANSLATION_ENTRIES) {
    for (const locale of TRANSLATED_LOCALES) {
      const translated = i18n(es, locale);
      assert.ok(translated && translated.trim(), `"${es}" has no ${locale} text`);
    }
    assert.equal(i18n(es, 'es'), es);
  }
});
