import { test, expect } from '@playwright/test';
import { makeTestPublicKey, stubHorizon } from './helpers.js';

const TEST_ADDRESS = makeTestPublicKey();
const TESTNET_PASSPHRASE = 'Test SDF Network ; September 2015';

test.describe('AYNQORA E2E', () => {
  test.beforeEach(async ({ page }) => {
    await stubHorizon(page);
  });

  test('la landing carga y muestra el h1', async ({ page }) => {
    await page.goto('/');
    const h1 = page.getByRole('heading', { level: 1 });
    await expect(h1).toBeVisible();
    await expect(h1).toContainText('Tus pagos,');
    await expect(h1).toContainText('sin fronteras.');
    await expect(page).toHaveTitle('AYNQORA');
  });

  test('la ruta privada #/app/overview muestra el login', async ({ page }) => {
    await page.goto('/#/app/overview');
    await expect(page.getByRole('heading', { level: 1, name: 'Bienvenido de nuevo' })).toBeVisible();
    await expect(page.locator('#login-form')).toBeVisible();
    // Sin sesión no se renderiza ninguna herramienta privada.
    await expect(page.getByRole('heading', { name: 'Resumen financiero' })).toHaveCount(0);
  });

  test.describe('modo explore', () => {
    test('vincula una dirección y crea una solicitud con enlace SEP-7 válido', async ({ page }) => {
      await page.goto('/#/explore/wallet');
      await page.locator('#wallet-address').fill(TEST_ADDRESS);
      await page.locator('#address-form').getByRole('button', { name: 'Consultar billetera' }).click();
      await expect(page.locator('.address-box')).toHaveText(TEST_ADDRESS);

      await page.goto('/#/explore/requests');
      await expect(page.locator('#receive-address')).toHaveValue(TEST_ADDRESS);
      await page.locator('#request-amount').fill('12.5');
      await page.locator('#request-concept').fill('Pedido E2E');
      await page.getByRole('button', { name: /Crear solicitud de cobro/ }).click();

      const modal = page.locator('#request-modal');
      await expect(modal).toBeVisible();
      await expect(modal.getByRole('heading', { level: 2 })).toContainText('XLM');

      const uri = await modal.locator('[data-action="copy"]').getAttribute('data-copy');
      expect(uri).toMatch(/^web\+stellar:pay\?/);
      const params = new URL(uri.replace('web+stellar:', 'https://sep7.invalid/')).searchParams;
      expect(params.get('destination')).toBe(TEST_ADDRESS);
      expect(params.get('amount')).toBe('12.5');
      expect(params.get('network_passphrase')).toBe(TESTNET_PASSPHRASE);
      expect(params.get('memo_type')).toBe('MEMO_TEXT');
      expect(params.get('memo')).toMatch(/^AQ[A-Z0-9]{1,17}$/);
      expect(params.has('asset_code')).toBe(false); // XLM nativo
    });

    // Depende de red: qrcodejs se carga desde cdn.jsdelivr.net.
    test('renderiza el QR (requiere CDN)', async ({ page }) => {
      await page.goto('/#/explore/wallet');
      await page.locator('#wallet-address').fill(TEST_ADDRESS);
      await page.locator('#address-form').getByRole('button', { name: 'Consultar billetera' }).click();
      await expect(page.locator('.address-box')).toHaveText(TEST_ADDRESS);

      const cdnReady = await page
        .waitForFunction(() => typeof window.QRCode === 'function', null, { timeout: 10_000 })
        .then(() => true, () => false);
      test.skip(!cdnReady, 'qrcodejs (CDN) no disponible: sin red');

      await page.goto('/#/explore/requests');
      await page.locator('#request-amount').fill('3');
      await page.getByRole('button', { name: /Crear solicitud de cobro/ }).click();
      await expect(page.locator('#request-qr img')).toBeVisible();
    });
  });

  test('el cambio de idioma traduce la interfaz', async ({ page }) => {
    await page.goto('/');
    await expect(page.locator('html')).toHaveAttribute('lang', 'es');
    await page.locator('#language-select').selectOption('en');
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    const h1 = page.getByRole('heading', { level: 1 });
    await expect(h1).toContainText('Your payments,');
    await expect(h1).toContainText('without borders.');
    await expect(h1).not.toContainText('Tus pagos');

    await page.locator('#language-select').selectOption('fr');
    await expect(h1).toContainText('Vos paiements,');
  });

  test.describe('responsive 375px', () => {
    test.use({ viewport: { width: 375, height: 812 } });

    const routes = ['/', '/#/login', '/#/explore/overview', '/#/explore/requests'];
    for (const route of routes) {
      test(`sin overflow horizontal en ${route}`, async ({ page }) => {
        await page.goto(route);
        await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
        await page.evaluate(() => document.fonts.ready);
        const { scrollWidth, clientWidth } = await page.evaluate(() => ({
          scrollWidth: document.documentElement.scrollWidth,
          clientWidth: document.documentElement.clientWidth,
        }));
        expect(scrollWidth).toBeLessThanOrEqual(clientWidth);
      });
    }
  });
});
