import { test, expect } from '@playwright/test';
import { makeTestPublicKey, stubHorizon } from './helpers.js';
import { ESCROW_ID, escrowServer, mockPayerAccount, mockPlatform } from './escrow-helpers.js';

const TEST_ADDRESS = makeTestPublicKey();
const PAYER_ADDRESS = makeTestPublicKey(9);
const E2E_USER = { id: 'e2e-user', email: 'payer@example.com' };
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

  test('la advertencia de red es visible y traducible fuera de la cabecera', async ({ page }) => {
    for (const route of ['/', '/#/login', '/#/explore/overview']) {
      await page.goto(route);
      await expect(page.locator('.site-header')).not.toContainText(/testnet/i);
      const notice=page.locator('.network-note');
      await expect(notice).toBeVisible();
      await expect(notice).toContainText('Stellar Testnet');
      await expect(notice).toContainText('los activos no tienen valor monetario');
    }
    await page.locator('#language-select').selectOption('en');
    await expect(page.locator('.network-note')).toContainText('assets have no monetary value');
  });

  test.describe('guía de primeros pasos (modo explore)', () => {
    test.beforeEach(async ({ page }) => {
      await page.addInitScript((address) => {
        if (!localStorage.getItem('aynqora.testnet.workspace.v1')) {
          localStorage.setItem('aynqora.testnet.workspace.v1', JSON.stringify({ address, requests: [], business: null }));
        }
      }, TEST_ADDRESS);
    });

    test('deriva los pasos del estado real, se puede omitir y reabrir, y recuerda la elección', async ({ page }) => {
      await page.goto('/#/explore/overview');
      const guide = page.locator('section.onboarding');
      await expect(guide).toBeVisible();
      await expect(guide.getByRole('heading', { level: 2 })).toContainText('3 pasos');
      // Billetera ya vinculada y sin verificación en explore -> paso 1 hecho; la cuenta no existe (Horizon 404) -> paso 2 en curso.
      await expect(guide.locator('.ob-step.is-done')).toHaveCount(1);
      await expect(guide.locator('.ob-step[aria-current="step"]')).toContainText('Activa tu cuenta');
      await expect(guide.getByText('1 de 3 pasos')).toBeVisible();

      await guide.getByRole('button', { name: 'Omitir guía' }).click();
      await expect(guide).toHaveCount(0);
      await page.reload();
      await expect(page.getByRole('button', { name: 'Guía de inicio' })).toBeVisible();
      await expect(page.locator('section.onboarding')).toHaveCount(0);

      await page.getByRole('button', { name: 'Guía de inicio' }).click();
      await expect(page.locator('section.onboarding')).toBeVisible();
    });
  });

  test.describe('Cobrar (punto de venta, modo explore)', () => {
    test.beforeEach(async ({ page }) => {
      await page.addInitScript((address) => {
        localStorage.setItem('aynqora.testnet.workspace.v1', JSON.stringify({ address, requests: [], business: null }));
        window.__streams = [];
        window.EventSource = class {
          constructor(url) { this.url = url; window.__streams.push(this); }
          close() { this.closed = true; }
        };
      }, TEST_ADDRESS);
    });

    test('Cobrar conserva título, selector y ancho al alternar de modalidad', async ({ page }) => {
      for (const [width, height] of [[320,568],[375,812],[390,844],[430,932],[768,1024],[1024,768],[1440,900],[1920,1080]]) {
        await page.setViewportSize({ width, height });
        await page.goto('/#/explore/charge');
        await page.locator('main[data-view="charge"]').waitFor();
        await page.evaluate(() => document.fonts.ready);
        const measure = () => page.evaluate(() => {
          const rect = selector => {
            const { x, y, width, height } = document.querySelector(selector).getBoundingClientRect();
            return { x, y, width, height };
          };
          const { x, width } = rect('.charge-workspace');
          return { title:rect('.charge-heading h1'), navigation:rect('.charge-mode-nav'), frame:{x,width} };
        });
        const quick = await measure();
        await page.locator('[data-charge-mode="requests"]').click();
        await expect(page.locator('main')).toHaveAttribute('data-view', 'requests');
        await expect(page.locator('[data-charge-mode="requests"]')).toHaveAttribute('aria-current','page');
        expect(await measure()).toEqual(quick);
        await expect(page.locator('#receive-address')).toHaveValue(TEST_ADDRESS);
        await page.locator('[data-charge-mode="quick"]').click();
        await expect(page.locator('main')).toHaveAttribute('data-view', 'charge');
        expect(await measure()).toEqual(quick);
      }
    });

    test('CLP aparece en las dos modalidades y muestra la referencia fechada', async ({ page }) => {
      await page.setViewportSize({width:320,height:568});
      await page.goto('/#/explore/charge');
      await page.locator('label.pos-chip').filter({has:page.locator('input[name="pos-currency"][value="CLP"]')}).click();
      await expect(page.locator('#pos-unit')).toHaveText('CLP');
      await expect(page.locator('#pos-equivalent')).toContainText('2026-12-18');
      await expect(page.locator('#pos-equivalent')).toContainText('1012.70 CLP');
      await page.locator('[data-charge-mode="requests"]').click();
      await page.locator('#request-currency').selectOption('CLP');
      await expect(page.locator('#request-amount')).toHaveAttribute('inputmode','numeric');
      await expect(page.locator('#price-preview-text')).toContainText('1012.70 CLP');
    });

    test('CNY y KRW aparecen en las dos modalidades y muestran su referencia fechada', async ({ page }) => {
      await page.setViewportSize({width:320,height:568});
      await page.goto('/#/explore/charge');
      const chip = code => page.locator('label.pos-chip').filter({has:page.locator(`input[name="pos-currency"][value="${code}"]`)});
      await chip('KRW').click();
      await expect(page.locator('#pos-unit')).toHaveText('KRW');
      await expect(page.locator('#pos-equivalent')).toContainText('1345.05 KRW');
      await page.getByRole('button', { name: '1', exact: true }).click();
      await page.keyboard.press('.');
      await expect(page.locator('#pos-amount')).toHaveText('1');
      await chip('CNY').click();
      await expect(page.locator('#pos-unit')).toHaveText('CNY');
      await expect(page.locator('#pos-equivalent')).toContainText('6.7038 CNY');
      await expect(page.locator('#pos-equivalent')).toContainText('2026-12-18');
      await page.locator('[data-charge-mode="requests"]').click();
      await page.locator('#request-currency').selectOption('KRW');
      await expect(page.locator('#request-amount')).toHaveAttribute('inputmode','numeric');
      await expect(page.locator('#price-preview-text')).toContainText('1345.05 KRW');
      await page.locator('#request-currency').selectOption('CNY');
      await expect(page.locator('#request-amount')).toHaveAttribute('inputmode','decimal');
      await expect(page.locator('#price-preview-text')).toContainText('6.7038 CNY');
    });

    test('el teclado en pantalla y el físico escriben el monto', async ({ page }) => {
      await page.goto('/#/explore/charge');
      const amount = page.locator('#pos-amount');
      await expect(amount).toHaveText('0');
      await expect(page.getByRole('button', { name: 'Generar QR' })).toBeDisabled();
      await page.getByRole('button', { name: '1', exact: true }).click();
      await page.getByRole('button', { name: '2', exact: true }).click();
      await page.keyboard.press('.');
      await page.keyboard.press('5');
      await expect(amount).toHaveText('12.5');
      await page.keyboard.press('Backspace');
      await page.keyboard.press('Backspace');
      await expect(amount).toHaveText('12');
      await page.getByRole('button', { name: 'Borrar todo' }).click();
      await expect(amount).toHaveText('0');
      await expect(page.getByRole('group', { name: 'Teclado numérico' })).toBeVisible();
    });

    test('genera el QR a pantalla completa y confirma al detectar el pago', async ({ page }) => {
      const hash = 'c'.repeat(64);
      let memo = '';
      await page.route(`https://horizon-testnet.stellar.org/transactions/${hash}`, (route) =>
        route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ hash, successful: true, memo_type: 'text', memo, created_at: new Date().toISOString() }) }));
      await page.route(`https://horizon-testnet.stellar.org/transactions/${hash}/operations?limit=200`, (route) =>
        route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ _embedded: { records: [{ type: 'payment', to: TEST_ADDRESS, asset_type: 'native', amount: '12.5' }] } }) }));

      await page.goto('/#/explore/charge');
      for (const key of ['1', '2', '.', '5']) await page.keyboard.press(key);
      await page.getByRole('button', { name: 'Generar QR' }).click();

      const overlay = page.getByRole('dialog', { name: /12,50|12\.50/ });
      await expect(overlay).toBeVisible();
      await expect(overlay).toBeFocused();
      await expect(overlay.getByText('Esperando el pago...')).toBeVisible();
      memo = (await overlay.locator('.pos-reference strong').textContent()).trim();
      expect(memo).toMatch(/^AQ[A-Z0-9]{1,17}$/);

      // El campo manual queda secundario, dentro del plegable.
      const help = overlay.locator('details.pos-help');
      await expect(help).not.toHaveAttribute('open', '');
      await expect(overlay.locator('#pos-hash')).toBeHidden();

      // Payment-watcher: llega el evento del stream de Horizon.
      await expect.poll(() => page.evaluate(() => window.__streams.length)).toBeGreaterThan(0);
      await page.evaluate(({ hash, address }) => {
        window.__streams.at(-1).onmessage({ data: JSON.stringify({ type: 'payment', id: '1', paging_token: '1', to: address, from: address, amount: '12.5', asset_type: 'native', transaction_hash: hash }) });
      }, { hash, address: TEST_ADDRESS });

      const paid = page.getByRole('dialog', { name: /Pago recibido/ });
      await expect(paid).toBeVisible();
      await expect(paid.locator('.pos-paid-amount')).toContainText('XLM');
      await expect(paid.getByRole('link', { name: /Ver comprobante/ })).toBeVisible();

      await paid.getByRole('button', { name: 'Nuevo cobro' }).click();
      await expect(page.locator('#pos-overlay')).toHaveCount(0);
      await expect(page.locator('#pos-amount')).toHaveText('0');
    });

    test('el plegable "¿Problemas con el pago?" ofrece el hash manual', async ({ page }) => {
      await page.goto('/#/explore/charge');
      await page.keyboard.press('3');
      await page.getByRole('button', { name: 'Generar QR' }).click();
      const overlay = page.locator('#pos-overlay');
      await overlay.getByText('¿Problemas con el pago?').click();
      await expect(overlay.locator('#pos-hash')).toBeVisible();
      await overlay.locator('#pos-hash').fill('abc');
      await overlay.getByRole('button', { name: 'Verificar pago' }).click();
      await expect(page.locator('#toast')).toContainText('Hash de transacción inválido');
      page.once('dialog', dialog => dialog.accept());
      await page.keyboard.press('Escape');
      await expect(page.locator('#pos-overlay')).toHaveCount(0);
    });
  });

  test.describe('Cobro con garantía (escrow, con mocks: sin backend, billetera ni red reales)', () => {
    const ESCROW_URL = `/#/escrow/${ESCROW_ID}`;

    test('un visitante sin sesión ve el cobro, su línea de tiempo y solo puede iniciar sesión', async ({ page }) => {
      await mockPlatform(page);
      await escrowServer(page, TEST_ADDRESS, PAYER_ADDRESS);
      await page.goto(ESCROW_URL);
      await expect(page.getByRole('heading', { level: 1, name: 'Café Andino' })).toBeVisible();
      await expect(page.locator('#escrow-status')).toHaveText('Borrador');
      await expect(page.locator('.pay-amount')).toContainText('USDC');
      await expect(page.locator('.escrow-timeline .escrow-step')).toHaveCount(5);
      await expect(page.getByRole('heading', { name: 'Cómo funciona la garantía' })).toBeVisible();
      await expect(page.getByRole('button', { name: 'Fondear' })).toHaveCount(0);
      await page.getByRole('button', { name: 'Iniciar sesión para continuar' }).click();
      await expect(page).toHaveURL(/#\/login$/);
      expect(await page.evaluate(() => sessionStorage.getItem('aynqora_return_hash'))).toContain(ESCROW_ID);
    });

    test('muestra cada estado con su mensaje y se traduce', async ({ page }) => {
      await mockPlatform(page);
      const server = await escrowServer(page, TEST_ADDRESS, PAYER_ADDRESS);
      const states = [
        [{ status: 'draft', expires_at: '2020-01-01T00:00:00Z' }, 'Vencido', /venció/],
        [{ status: 'cancelled' }, 'Cancelado', /canceló este cobro/],
        [{ status: 'disputed', contract_id: `C${'D'.repeat(55)}`, payer_address: PAYER_ADDRESS }, 'En disputa', /disputa abierta/],
        [{ status: 'tampered', contract_id: `C${'D'.repeat(55)}` }, 'Revisión requerida', /cambios inesperados/],
        [{ status: 'released', contract_id: `C${'D'.repeat(55)}`, payer_address: PAYER_ADDRESS }, 'Liberado', /pasaron al comercio/],
      ];
      for (const [row, tag, message] of states) {
        server.row = { ...server.row, expires_at: '2099-01-01T00:00:00Z', ...row };
        await page.goto('about:blank');
        await page.goto(ESCROW_URL);
        await expect(page.locator('#escrow-status')).toHaveText(tag);
        await expect(page.locator('.escrow-card .notice').first()).toContainText(message);
        await expect(page.getByRole('button', { name: 'Iniciar sesión para continuar' })).toHaveCount(0);
      }
      await page.locator('#language-select').selectOption('en');
      await expect(page.locator('#escrow-status')).toHaveText('Released');
      await expect(page.getByRole('heading', { name: 'How the escrow works' })).toBeVisible();
    });

    test('un enlace inválido o inexistente da un mensaje claro', async ({ page }) => {
      await mockPlatform(page);
      await page.goto('/#/escrow/no-es-un-uuid');
      await expect(page.getByRole('heading', { level: 1, name: 'El enlace no es válido' })).toBeVisible();
    });

    test('el pagador con sesión fondea en dos firmas, confirma la entrega y la página se actualiza', async ({ page }) => {
      await mockPlatform(page, { user: E2E_USER, payerAddress: PAYER_ADDRESS });
      await mockPayerAccount(page, PAYER_ADDRESS);
      const server = await escrowServer(page, TEST_ADDRESS, PAYER_ADDRESS);
      await page.goto(ESCROW_URL);
      await page.getByRole('button', { name: 'Fondear' }).click();
      await expect(page.locator('#escrow-status')).toHaveText('Fondos en garantía', { timeout: 20_000 });
      expect(server.calls.filter(([kind]) => kind !== 'sync').map(call => call.slice(0, 2).join(':')))
        .toEqual(['action:deploy', 'submit:deploy', 'action:fund', 'submit:fund']);
      expect(await page.evaluate(() => window.__signed)).toEqual(['xdr-deploy', 'xdr-fund']);

      // Confirmar la entrega pide una confirmación explícita antes de firmar.
      await page.getByRole('button', { name: 'Confirmar entrega' }).click();
      await expect(page.getByText('no se pueden recuperar')).toBeVisible();
      expect(await page.evaluate(() => window.__signed.length)).toBe(2);
      await page.getByRole('button', { name: 'Sí, confirmar y liberar' }).click();
      await expect(page.locator('#escrow-status')).toHaveText('Liberado', { timeout: 20_000 });
      await expect(page.getByRole('button', { name: 'Disputar' })).toHaveCount(0);
      expect(server.calls.at(-1).slice(0, 2)).toEqual(['submit', 'approve_release']);
    });

    test('la disputa exige un motivo y congela el cobro', async ({ page }) => {
      await mockPlatform(page, { user: E2E_USER, payerAddress: PAYER_ADDRESS });
      const server = await escrowServer(page, TEST_ADDRESS, PAYER_ADDRESS, { status: 'funded', contract_id: `C${'D'.repeat(55)}`, payer_address: PAYER_ADDRESS });
      await page.goto(ESCROW_URL);
      await page.getByRole('button', { name: 'Conectar mi billetera' }).click();
      await page.getByRole('button', { name: 'Disputar' }).click();
      await expect(page.locator('#escrow-dispute-reason')).toBeVisible();
      await page.getByRole('button', { name: 'Abrir disputa' }).click(); // campo vacío: el navegador no envía el formulario
      expect(server.calls.some(([kind]) => kind === 'action')).toBe(false);
      await page.locator('#escrow-dispute-reason').fill('El pedido no llegó');
      await page.getByRole('button', { name: 'Abrir disputa' }).click();
      await expect(page.locator('#escrow-status')).toHaveText('En disputa', { timeout: 20_000 });
    });

    test('el sondeo de 15 s no borra el motivo de la disputa ni su foco, y se detiene mientras el panel está abierto', async ({ page }) => {
      await mockPlatform(page, { user: E2E_USER, payerAddress: PAYER_ADDRESS });
      await escrowServer(page, TEST_ADDRESS, PAYER_ADDRESS, { status: 'funded', contract_id: `C${'D'.repeat(55)}`, payer_address: PAYER_ADDRESS });
      let reads = 0;
      page.on('request', request => { if (request.url().includes('/__test/rpc/')) reads += 1; });
      await page.clock.install();
      await page.goto(ESCROW_URL);
      await page.getByRole('button', { name: 'Conectar mi billetera' }).click();
      await expect(page.getByRole('button', { name: 'Disputar' })).toBeVisible();

      // Control: con la página normal el sondeo sí relee el cobro.
      const before = reads;
      await page.clock.runFor(16_000);
      await expect.poll(() => reads).toBeGreaterThan(before);

      await page.getByRole('button', { name: 'Disputar' }).click();
      const reason = page.locator('#escrow-dispute-reason');
      await reason.fill('El pedido no llegó y nadie responde');
      await expect(reason).toBeFocused();
      const afterOpen = reads;
      await page.clock.runFor(46_000); // más de tres ciclos de 15 s
      await page.waitForTimeout(150);
      expect(reads).toBe(afterOpen);
      await expect(reason).toHaveValue('El pedido no llegó y nadie responde');
      await expect(reason).toBeFocused();

      // Cerrar el panel reanuda el sondeo.
      await page.getByRole('button', { name: 'Volver' }).click();
      await page.clock.runFor(16_000);
      await expect.poll(() => reads).toBeGreaterThan(afterOpen);
    });

    test('un re-render completo (cambio de idioma) conserva lo escrito en el formulario de solicitudes', async ({ page }) => {
      await page.addInitScript((address) => {
        localStorage.setItem('aynqora.testnet.workspace.v1', JSON.stringify({ address, requests: [], business: null }));
      }, TEST_ADDRESS);
      await page.goto('/#/explore/requests');
      await page.locator('#request-amount').fill('42.5');
      await page.locator('#request-concept').fill('Pedido sin enviar');
      await page.locator('#language-select').selectOption('en');
      await expect(page.locator('label[for="request-amount"]')).toHaveText('Amount');
      await expect(page.locator('#request-amount')).toHaveValue('42.5');
      await expect(page.locator('#request-concept')).toHaveValue('Pedido sin enviar');
    });

    test('sin USDC habilitado ofrece Habilitar USDC y no pide ninguna firma', async ({ page }) => {
      await mockPlatform(page, { user: E2E_USER, payerAddress: PAYER_ADDRESS });
      await mockPayerAccount(page, PAYER_ADDRESS, { usdc: null });
      const server = await escrowServer(page, TEST_ADDRESS, PAYER_ADDRESS);
      await page.goto(ESCROW_URL);
      await page.getByRole('button', { name: 'Fondear' }).click();
      await expect(page.getByRole('button', { name: 'Habilitar USDC' })).toBeVisible();
      expect(server.calls).toEqual([]);
    });

    for (const width of [320, 375, 390, 768, 1280]) test(`sin overflow horizontal a ${width}px en la página pública`, async ({ page }) => {
      await page.setViewportSize({ width, height: 812 });
      await mockPlatform(page);
      await escrowServer(page, TEST_ADDRESS, PAYER_ADDRESS);
      await page.goto(ESCROW_URL);
      await expect(page.getByRole('heading', { level: 1, name: 'Café Andino' })).toBeVisible();
      const { scrollWidth, clientWidth } = await page.evaluate(() => ({ scrollWidth: document.documentElement.scrollWidth, clientWidth: document.documentElement.clientWidth }));
      expect(scrollWidth).toBeLessThanOrEqual(clientWidth);
    });

    test('en explore la opción "Cobro con garantía" está deshabilitada con una explicación', async ({ page }) => {
      await page.goto('/#/explore/requests');
      await expect(page.getByRole('radio', { name: 'Cobro con garantía' })).toBeDisabled();
      await expect(page.locator('#escrow-kind-note')).toContainText('necesita una cuenta');
      await expect(page.locator('#escrow-panel')).toContainText('Inicia sesión para usarlo');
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

    const routes = ['/', '/#/login', '/#/explore/overview', '/#/explore/requests', '/#/explore/charge'];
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
