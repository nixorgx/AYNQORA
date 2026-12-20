import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { i18n } from '../src/locale.js';

// The literals built in app.js must match a dictionary entry exactly (template placeholders aside).
const appSource = readFileSync(new URL('../src/app.js', import.meta.url), 'utf8');

test('the send confirmation built in app.js is translated in every language', () => {
  assert.ok(appSource.includes('Enviar ${state.sendAmount} ${state.sendAssetCode} de Testnet a ${state.sendDestination}? Debes confirmar la firma en tu billetera.'));
  const text = 'Enviar 5 XLM de Testnet a GABC? Debes confirmar la firma en tu billetera.';
  for (const locale of ['en', 'pt', 'fr']) {
    const translated = i18n(text, locale);
    assert.notEqual(translated, text, locale);
    assert.ok(translated.includes('5 XLM') && translated.includes('GABC'), translated);
  }
});

test('the pay-with-wallet confirmation and the request counter are translated', () => {
  assert.ok(appSource.includes('¿Pagar ${request.amount} ${request.assetCode} a ${who}? Confirmarás la firma en tu billetera Varial.'));
  assert.ok(appSource.includes("countLabel(list.length,'registrada','registradas')"));
  assert.equal(i18n('¿Pagar 5 XLM a Café? Confirmarás la firma en tu billetera Varial.', 'en'), 'Pay 5 XLM to Café? You will confirm the signature in your Varial wallet.');
  assert.equal(i18n('3 registradas', 'en'), '3 registered'); // the team's dynamic-message translation wins over the {0} template
  assert.equal(i18n('3 registradas', 'fr'), '3 enregistrées');
});
