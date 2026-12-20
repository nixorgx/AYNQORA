// No session, storage export, transaction submission or wallet access.
import assert from 'node:assert/strict';
import * as sdk from '@stellar/stellar-sdk';
import { chromium } from '@playwright/test';
import { createPricing, MAX_PRICE_AGE_SECONDS } from '../src/pricing.js';
import { USDC_TESTNET_ISSUER } from '../src/utils.js';

const pricing = createPricing({ sdk });
const quote = await pricing.quote({amount:'1', currency:'USD', asset:'XLM'});
assert.ok(quote.units > 0n && quote.price.ageSeconds <= MAX_PRICE_AGE_SECONDS);
console.log('Reflector Testnet', pricing.contract, quote.price.timestamp, quote.price.ageSeconds, 'seconds, 1 USD in XLM',quote.amount);
const browser = await chromium.launch();
try {
  const page = await browser.newPage({locale:'es-BO', viewport:{width:390,height:844}});
  const url = 'https://aynqora.vercel.app';
  const rpc = [];
  page.on('response', response => {
    if (new URL(response.url()).hostname === 'soroban-testnet.stellar.org' && response.request().method() === 'POST') rpc.push(response.status());
  });
  await page.goto(url+'/#/explore/wallet');
  await page.locator('#wallet-address').fill(USDC_TESTNET_ISSUER);
  await page.locator('#address-form button[type=submit]').click();
  await page.locator('.address-box').first().waitFor();
  await page.goto(url+'/#/explore/requests');
  await page.locator('#request-amount').fill('1');
  await page.locator('#request-currency').selectOption('USD');
  await page.waitForFunction(()=>document.querySelector('#price-preview-text')?.textContent.includes('≈'));
  const text=await page.locator('#price-preview-text').innerText();
  assert.match(text,/Reflector/);
  assert.ok(rpc.length>=2 && rpc.every(s=>s===200));
  console.log('Production USD',text.slice(0,160),rpc);
  await page.locator('#request-currency').selectOption('BOB');
  await page.waitForFunction(()=>document.querySelector('#price-preview-text')?.textContent.includes('BOB'));
  const bob=await page.locator('#price-preview-text').innerText();
  assert.match(bob,/manual/i);
  console.log('BOB reference',bob.slice(0,200));
} finally { await browser.close(); }
