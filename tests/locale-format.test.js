import test from 'node:test';
import assert from 'node:assert/strict';
import { LOCALE_TAGS, localeTag, formatAmount, formatDate } from '../src/utils.js';
import { LOCALES } from '../src/locale.js';

test('maps every supported language to a BCP 47 tag',()=>{
  assert.deepEqual(LOCALES.map(localeTag),['es-BO','en-US','pt-BR','fr-FR']);
  assert.deepEqual(Object.keys(LOCALE_TAGS).sort(),[...LOCALES].sort());
});

test('falls back to es-BO for unknown languages',()=>{
  assert.equal(localeTag('de'),'es-BO');
  assert.equal(localeTag(undefined),'es-BO');
});

test('formats amounts with the locale separators',()=>{
  assert.equal(formatAmount(1234.5,2,7,'en'),'1,234.50');
  assert.equal(formatAmount(1234.5,2,7,'es'),new Intl.NumberFormat('es-BO',{minimumFractionDigits:2,maximumFractionDigits:7}).format(1234.5));
  assert.equal(formatAmount(1234.5,2,7,'fr'),new Intl.NumberFormat('fr-FR',{minimumFractionDigits:2,maximumFractionDigits:7}).format(1234.5));
  assert.equal(formatAmount('0.1234567',2,7,'en'),'0.1234567');
});

test('returns a dash for invalid amounts',()=>{
  assert.equal(formatAmount('abc',2,7,'en'),'—');
});

test('formats dates per locale and dashes invalid dates',()=>{
  const value='2026-12-10T15:30:00Z';
  assert.equal(formatDate(value,'en'),new Intl.DateTimeFormat('en-US',{day:'2-digit',month:'short',hour:'2-digit',minute:'2-digit'}).format(new Date(value)));
  assert.notEqual(formatDate(value,'en'),formatDate(value,'pt'));
  assert.equal(formatDate('nope','en'),'—');
  assert.equal(formatDate(null,'en'),'—');
});
