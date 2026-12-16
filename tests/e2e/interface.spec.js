import { test, expect } from '@playwright/test';
import { makePaymentUri } from '../../src/utils.js';
import { makeTestPublicKey, stubHorizon } from './helpers.js';

test.use({ viewport: { width: 375, height: 812 }, reducedMotion: 'reduce' });

test.beforeEach(async ({ page }) => {
  await stubHorizon(page);
  await page.route('https://**/*', route => route.abort());
});

test('los accesos del panel llevan a pagar, recibir y consultar movimientos', async ({ page }) => {
  await page.goto('/#/explore/overview');
  await expect(page.locator('.workspace-nav')).toBeInViewport();
  await expect(page.getByText('Movimientos recientes')).toBeInViewport();
  const nav = page.getByRole('navigation', { name: 'Acciones frecuentes' });
  await expect(nav.locator('[href="#/explore/transactions"]')).toHaveCount(0);
  for (const route of ['receive', 'send', 'scan', 'overview']) {
    await nav.locator(`[href="#/explore/${route}"]`).click();
    await expect(page.locator('main')).toHaveAttribute('data-view', route);
    await expect(nav.locator('[aria-current]')).toHaveAttribute('href', '#/explore/' + route);
    if (route === 'receive') await expect(page.getByText('Listo para compartir')).toHaveCount(0);
  }
  // Movimientos moved from the bottom bar into the menu on phones.
  await page.locator('#menu-trigger').click();
  await page.locator('.drawer [href="#/explore/transactions"]').click();
  await expect(page.locator('main')).toHaveAttribute('data-view', 'transactions');
  await expect(page.locator('.drawer')).toHaveCount(0);
});

test('la solicitud SEP-7 abre una revisión con el destino completo sin confirmar', async ({ page }) => {
  const address = makeTestPublicKey(9);
  await page.goto('/#/explore/scan');
  await page.locator('#qr-text').fill(makePaymentUri({ address, amount: '12.50', memo: 'Café' }));
  await page.locator('#qr-import-form button').click();
  const review = page.locator('.transfer-review');
  await expect(review).toBeFocused();
  await expect(review).toContainText(address);
  await expect(review).toContainText('Café');
  await expect(review).toContainText('comisión');
  await expect(review.locator('[data-action="sign-transfer"]')).toBeDisabled();
  await expect(review.getByRole('link', { name: 'Vincular billetera' })).toHaveAttribute('href', '#/explore/wallet');
  await expect(page.locator('.notice.confirmed')).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
});

test('los seis diseños cambian la vista previa sin emitir una tarjeta', async ({ page }) => {
  await page.goto('/#/explore/card');
  await page.locator('#ayn-card-theme-trigger').click();
  const designs = page.locator('.ayn-theme-option');
  await expect(designs).toHaveCount(6);
  for (const design of await designs.all()) {
    await design.click();
    await expect(design).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('.ayn-card-display > .ayn-card-visual')).toHaveClass(
      new RegExp('theme-' + await design.getAttribute('data-theme') + ' not-issued')
    );
  }
});


test('filtrar movimientos conserva los importes y los enlaces de la consulta', async ({page}) => {
  const address = makeTestPublicKey();
  await page.addInitScript(address => {
    localStorage.setItem('aynqora.testnet.workspace.v1',JSON.stringify({address,requests:[],business:null}));
  },address);
  const records = ['received','sent'].map((direction,i) => ({
    id:String(i+1), transaction_hash:String(i+1).repeat(64), type:'payment',
    from:direction==='sent'?address:makeTestPublicKey(3),
    to:direction==='received'?address:makeTestPublicKey(4),
    asset_type:'native', amount:i?'5.50':'10.00', created_at:'2026-12-10T10:00:00Z'
  }));
  await page.route('https://horizon-testnet.stellar.org/**', route => route.fulfill({
    json:route.request().url().includes('/payments') ? {_embedded:{records}} : {balances:[{asset_type:'native',balance:'35'}]}
  }));
  await page.goto('/#/explore/transactions');
  const rows = page.locator('.transaction-row');
  await expect(rows).toHaveCount(2);
  const links = await rows.evaluateAll(items => items.map(item => item.href));
  for (const [i,label] of ['Recibidos','Enviados'].entries()) {
    await page.getByRole('button',{name:label,exact:true}).click();
    await expect(rows).toHaveCount(1);
    await expect(rows).toHaveAttribute('href',links[i]);
    await expect(rows).toContainText(i?'−5,50 XLM':'+10,00 XLM');
  }
  await page.getByRole('button',{name:'Todos',exact:true}).click();
  await expect(rows).toHaveCount(2);
  const search = page.getByRole('searchbox', {name:'Buscar movimientos'});
  await search.fill('5,50');
  await expect(rows).toHaveCount(1);
  await expect(rows).toHaveAttribute('href',links[1]);
  await page.getByRole('button',{name:'Recibidos',exact:true}).click();
  await expect(page.getByText(/Sin coincidencias/)).toBeVisible();
  await search.fill(makeTestPublicKey(3));
  await expect(rows).toHaveAttribute('href',links[0]);

  await page.locator('.workspace-nav [data-page="overview"]').click();
  await page.getByRole('button',{name:'Ocultar importes del resumen'}).click();
  await expect(page.locator('.balance-hero h2')).toContainText('••••');
  await expect(page.locator('.transaction-amount').first()).toHaveText('••••');
  await page.getByRole('button',{name:'Mostrar importes del resumen'}).click();
  await expect(page.locator('.balance-hero h2')).toContainText('35,00');
  await expect(rows.first()).toHaveAttribute('href',links[0]);
});

test('desde la portada se accede al lector, a la conversión y al QR de recepción', async ({page}) => {
  await page.goto('/');
  await page.locator('.hero-actions').getByRole('link',{name:'Pagar con QR'}).click();
  await page.locator('[data-action="jump-quote"]').click();
  await expect(page.locator('#smart-panel')).toBeFocused();
  await expect(page.locator('#smart-bob-amount')).toBeInViewport();
  await page.locator('.workspace-nav [data-page=receive]').click();
  await expect(page.locator('#quick-receive-form')).toBeVisible();
  await page.locator('.workspace-nav [data-page=scan]').click();
  await expect(page.locator('#qr-import-form')).toBeVisible();
});

test('el menú ofrece un solo acceso a Cobrar, con dos flujos conservados', async ({page}) => {
  await page.setViewportSize({width:1280,height:800});
  await page.goto('/');
  await page.locator('.cover-link').click();
  await expect(page.locator('#ayn-card-theme-trigger')).toBeVisible();
  await page.locator('#menu-trigger').click();
  await expect(page.locator('.drawer [data-page="requests"]')).toHaveCount(0);
  await page.locator('.drawer [data-page="charge"]').click();
  await expect(page.locator('main')).toHaveAttribute('data-view','charge');
  await expect(page.locator('.charge-mode-nav [data-charge-mode="quick"]')).toHaveAttribute('aria-current','page');
  await page.locator('.charge-mode-nav [data-charge-mode="requests"]').click();
  await expect(page.locator('main')).toHaveAttribute('data-view','requests');
  await expect(page.locator('#create-form')).toBeVisible();
  await expect(page.locator('#request-history')).toBeVisible();
  await page.locator('.charge-mode-nav [data-charge-mode="quick"]').click();
  await expect(page.locator('.pos-keypad')).toBeVisible();
  await page.locator('#menu-trigger').click();
  await page.locator('.drawer [data-page="card"]').click();
  await expect(page.locator('main')).toHaveAttribute('data-view','card');
});

test('si falla la librería QR permite copiar el enlace sin ofrecer una descarga vacía', async ({page}) => {
  await page.addInitScript(address => {
    localStorage.setItem('aynqora.testnet.workspace.v1',JSON.stringify({address,requests:[],business:null}));
  },makeTestPublicKey());
  await page.goto('/#/explore/receive');
  await expect(page.locator('#receive-qr')).toHaveAttribute('role','status');
  await expect(page.locator('[data-qr-target="receive-qr"]')).toBeDisabled();
  await expect(page.getByRole('button',{name:'Copiar enlace'})).toBeEnabled();
});

test('la galería de portada cambia los seis acabados sin alterar la tarjeta de la cuenta', async ({page}) => {
  await page.goto('/');
  const options=page.locator('.collection-options button');
  await expect(options).toHaveCount(6);
  for(const option of await options.all()){
    await option.click();
    const theme=await option.getAttribute('data-design');
    await expect(page.locator('.cover-link .identity-art:last-child')).toHaveClass(new RegExp('theme-'+theme));
    await expect(page.locator('#gallery-name')).toHaveText(await option.getAttribute('aria-label'));
    await expect(option).toBeFocused();
  }
  await page.locator('.cover-link').click();
  await expect(page.locator('.ayn-card-display > .ayn-card-visual')).toHaveClass(/theme-original not-issued/);
});

test('el resumen permite abrir las cuatro operaciones y la tarjeta en móvil', async ({page}) => {
  for(const route of ['scan','send','receive','charge','card']){
    await page.goto('/#/explore/overview');
    const region=['scan','send','receive'].includes(route)?'.workspace-nav':'.account-hero';
    const link=page.locator(region+' a[href="#/explore/'+route+'"]');
    await expect(link).toBeInViewport();
    await link.click();
    await expect(page.locator('main')).toHaveAttribute('data-view',route);
  }
});


test('el menu sale desde el borde izquierdo y ocupa toda la altura', async ({page}) => {
  await page.emulateMedia({reducedMotion:'reduce'});
  for (const width of [360,375,430,768,960,1280]) {
    await page.setViewportSize({width,height:800});
    await page.goto('/#/explore/charge');
    await page.locator('#menu-trigger').click();
    const menu=page.locator('#site-menu');
    await expect(menu).toBeVisible();
    const menuBox=await menu.boundingBox();
    expect(menuBox.x).toBe(0);
    expect(menuBox.y).toBe(0);
    expect(menuBox.height).toBeGreaterThanOrEqual(799);
    expect(menuBox.width).toBeLessThanOrEqual(Math.min(328,width-48)+1);
    expect(menuBox.x+menuBox.width).toBeLessThanOrEqual(width-47);
    expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width+1);
    await page.keyboard.press('Escape');
    await expect(menu).toHaveCount(0);
    await page.locator('#menu-trigger').click();
    await page.mouse.click(width-5,40);
    await expect(menu).toHaveCount(0);
  }
});


test('el boton de menu queda cerca del borde izquierdo en escritorio y telefono', async ({page}) => {
  for (const width of [360,375,430,768,1024,1440]) {
    await page.setViewportSize({width,height:800});
    await page.goto('/#/explore/charge');
    const menu=page.locator('#menu-trigger');
    await expect(menu).toBeVisible();
    const box=await menu.boundingBox();
    const maxLeft=width<=389?7:width<=620?9:width<=959?11:13;
    expect(box.x).toBeLessThanOrEqual(maxLeft);
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width+1);
  }
});
