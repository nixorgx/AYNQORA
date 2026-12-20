import {test,expect} from '@playwright/test';
import {makeTestPublicKey} from './helpers.js';
import {mockPlatform} from './escrow-helpers.js';
import {APP_PAGES} from '../../src/routes.js';

test.use({reducedMotion:'reduce'});
const address=makeTestPublicKey(7), wallet_address=makeTestPublicKey(9);
const business={business_name:'Café Norte',category:'food',wallet_address};
function row(workspace,concept,status='pending'){
  return {id:concept,network:'testnet',workspace,concept,status,amount:'2',assetCode:'XLM',
    createdAt:new Date().toISOString(),address:workspace==='business'?wallet_address:address,memo:'AYN-123'};
}
test.beforeEach(async({page})=>{
  await page.route('https://**/*',r=>r.abort());
  await page.route('https://horizon-testnet.stellar.org/**',r=>r.fulfill({
    json:r.request().url().includes('payments')?{_embedded:{records:[]}}:{balances:[{asset_type:'native',balance:'35'}]}
  }));
});
async function fixture(page){
  await page.addInitScript(data=>localStorage.setItem('aynqora.testnet.workspace.v1',JSON.stringify(data)),{
    address,business,requests:[row('business','Pedido comercial'),row('personal','Gasto personal'),row('personal','Anterior','expired')]
  });
}
async function checkLayout(page){
  const result=await page.evaluate(()=>{
    const main=document.querySelector('main');
    const nav=document.querySelector('.workspace-nav')?.getBoundingClientRect();
    const box=main.getBoundingClientRect();
    return {width:Math.max(0,document.documentElement.scrollWidth-innerWidth,main.scrollWidth-main.clientWidth),
      overlap:nav?Math.max(0,Math.min(box.right,nav.right)-Math.max(box.left,nav.left))*
        Math.max(0,Math.min(box.bottom,nav.bottom)-Math.max(box.top,nav.top)):0};
  });
  expect(result,page.url()).toEqual({width:0,overlap:0});
}
async function reachable(control){
  await control.evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}));
  await expect(control).toBeInViewport({ratio:0.95});
  expect(await control.evaluate(el=>{
    const b=el.getBoundingClientRect();
    return el.contains(document.elementFromPoint(b.x+b.width/2,b.y+b.height/2));
  })).toBe(true);
}
for(const width of [320,375,390,768,1024,1280,1440]){
  test('una sola navegación y dos espacios a '+width+' px',async({page})=>{
    await fixture(page);
    await page.setViewportSize({width,height:812});
    await page.goto('/#/explore/overview');
    const nav=page.locator('.workspace-nav'), trigger=page.locator('#menu-trigger');
    await expect(nav).toHaveCount(width<960?1:0);
    await expect(trigger).toHaveCount(1);
    await expect(page.locator('.drawer,.drawer-shade')).toHaveCount(0);
    await expect(page.locator('.request-preview')).toHaveCount(1);
    await expect(page.locator('.request-preview')).toContainText('Gasto personal');
    const links=()=>page.locator(':is(.workspace-nav,.drawer) a').evaluateAll(els=>els.map(el=>el.hash));
    if(width<960){
      await expect(nav.locator('a')).toHaveCount(4);
      await expect(nav.locator('[data-page="transactions"]')).toHaveCount(0);
    }
    await trigger.press('Enter');
    if(width<960){
      const order=await page.locator('.drawer-nav a').evaluateAll(els=>els.map(el=>el.dataset.page));
      expect(order).toEqual(['charge','transactions','wallet','card']);
      await expect(page.locator('.drawer-nav [data-action="signout"]')).toHaveCount(0);
    }
    await expect(page.locator('.drawer a').first()).toBeFocused();
    await expect(page.locator('.drawer')).toHaveCount(1);
    await expect(page.locator('.drawer [href="#/terms"]')).toHaveCount(0);
    await expect(page.locator('footer a').last()).toHaveAttribute('href','#/terms');
    const urls=await links();
    expect(new Set(urls).size).toBe(urls.length);
    for(const route of APP_PAGES.filter(r=>!['profile','business','requests'].includes(r))){
      expect(urls).toContain('#/explore/'+route);
    }
    expect(urls).not.toContain('#/explore/requests');
    expect(urls.filter(url=>url==='#/explore/charge')).toHaveLength(1);
    await page.keyboard.press('Escape');
    await expect(trigger).toBeFocused();
    await expect(page.locator('.drawer')).toHaveCount(0);
    await trigger.click();
    await page.locator('.drawer-top button').click();
    await expect(trigger).toBeFocused();
    await trigger.click();
    await page.mouse.click(width-5,40);
    await expect(page.locator('.drawer')).toHaveCount(0);
    await page.locator('#workspace-select').selectOption('business');
    await expect(page.locator('main')).toHaveAttribute('data-view','business');
    await expect(page.locator('#workspace-select')).toHaveValue('business');
    await expect(page.locator('main')).toContainText('Pedido comercial');
    await expect(page.locator('main')).not.toContainText('Gasto personal');
    await expect(page.locator('#workspace-select option[value=overview]')).toHaveCount(1);
    await checkLayout(page);
    for(const id of ['cashier','history','identity']){
      if(width>=960)await trigger.click();
      await page.locator('[aria-controls="merchant-'+id+'"]').click();
      await expect(page.locator('#merchant-'+id)).toBeFocused();
      await expect(page.locator('.space-switch')).toBeInViewport({ratio:1});
      if(width<960)await expect(nav).toBeInViewport({ratio:0.95});
    }
    for(const selector of ['#business-charge-form button','[data-action="business-export"]','.business-history [data-action="verify"]']){
      await reachable(page.locator(selector));
    }
    await page.locator('[data-action="business-profile"]').click();
    await expect(page.locator('#business-form')).toBeVisible();
    await page.locator('#workspace-select').selectOption('overview');
    await expect(page.locator('.request-preview')).toContainText('Gasto personal');
    for(const route of ['charge','requests','card','wallet','transactions','receive','scan','send','overview']){
      if(route==='requests'){
        await page.locator('.charge-mode-nav [data-charge-mode="requests"]').click();
      }else{
        if(!await nav.locator('[data-page="'+route+'"]').count())await trigger.click();
        await page.locator(':is(.workspace-nav,.drawer) [data-page="'+route+'"]').click();
      }
      await expect(page.locator('main')).toHaveAttribute('data-view',route);
      await expect(page.locator('.drawer')).toHaveCount(0);
      await checkLayout(page);
      if(route==='charge'){
        await expect(page.locator('.pos-generate')).toBeInViewport({ratio:1});
        const key=await page.locator('.pos-key').first().boundingBox();
        expect(key.height).toBeGreaterThanOrEqual(44);
        expect(key.height).toBeLessThanOrEqual(60);
        await reachable(page.locator('.pos-generate'));
      }
      if(route==='requests'){
        await expect(page.locator('.charge-mode-nav [data-charge-mode="requests"]')).toHaveAttribute('aria-current','page');
        await reachable(page.locator('#create-form button[type=submit]'));
        await page.locator('[aria-controls=request-history]').click();
        await expect(page.locator('#request-history')).toBeFocused();
      }
    }
  });
}
test('al pasar a escritorio se desmonta el menú sin perder el borrador',async({page})=>{
  await page.setViewportSize({width:768,height:800});
  await page.goto('/#/explore/requests');
  await page.locator('#request-concept').fill('Pedido 32');
  await page.locator('#menu-trigger').click();
  await page.setViewportSize({width:1024,height:800});
  await expect(page.locator('.workspace-nav,.drawer')).toHaveCount(0);
  await expect(page.locator('#menu-trigger')).toHaveAttribute('aria-expanded','false');
  await expect(page.locator('#request-concept')).toHaveValue('Pedido 32');
  await page.setViewportSize({width:375,height:800});
  await expect(page.locator('#menu-trigger')).toHaveCount(1);
  await expect(page.locator('#request-concept')).toHaveValue('Pedido 32');
});
test('sesión simulada conserva rutas privadas y acceso al perfil',async({page})=>{
  await mockPlatform(page,{user:{id:'p1',email:'persona@example.invalid'}});
  await page.goto('/#/app/overview');
  await page.locator('#workspace-select').selectOption('business');
  await expect(page).toHaveURL(/#\/app\/business$/);
  await expect(page.locator('main h1')).toHaveText('Mi comercio');
  await page.locator('#workspace-select').selectOption('overview');
  await expect(page).toHaveURL(/#\/app\/overview$/);
  await page.locator('header [href="#/app/profile"]').click();
  await expect(page.locator('#profile-name-form')).toBeVisible();
  await checkLayout(page);
});

test('cada herramienta de portada abre su destino y la sesión sigue siendo opcional',async({page})=>{
  await page.goto('/');
  for(const route of ['send','receive','transactions','wallet','business']){
    await page.locator('.public-tools [href="#/explore/'+route+'"]').click();
    await expect(page.locator('main')).toHaveAttribute('data-view',route);
    await page.locator('header .logo-link').click();
  }
  await page.locator('.how-step [href="#/explore/requests"]').click();
  await expect(page.locator('#create-form')).toBeVisible();
  await page.locator('header .logo-link').click();
  await page.locator('header [href="#/login"]').click();
  await expect(page.locator('[href="#/explore/overview"]')).toHaveCount(1);
  await page.locator('[href="#/register"]').click();
  await expect(page.locator('#register-form')).toBeVisible();
  await page.locator('[href="#/terms"]').click();
  await expect(page.locator('.terms-document')).toBeVisible();
});

test('el pie legal es accesible en móvil y abre la sección de privacidad',async({page})=>{
  await page.setViewportSize({width:375,height:740});
  await page.goto('/#/explore/charge');
  await reachable(page.locator('footer a').last());
  await page.locator('footer [href="#/terms?privacy"]').click();
  await expect(page.locator('#privacy')).toBeFocused();
  await expect(page.locator('#privacy h2')).toBeInViewport();
});

test('el terminal distingue activo y moneda incluso después de cambiar de idioma',async({page})=>{
  await fixture(page);
  await page.goto('/#/explore/charge');
  for(const asset of ['USDC','XLM']){
    await page.locator('input[name=pos-asset][value^="'+asset+':"]').check();
    for(const currency of ['BOB','USD','']){
      await page.locator('input[name=pos-currency][value="'+currency+'"]').check();
      await expect(page.locator('#pos-unit')).toHaveText(currency||asset);
      await expect(page.locator('[data-pos-unit-label]')).toHaveText(asset);
      await page.locator('#language-select').selectOption(currency==='USD'?'en':'es');
      await expect(page.locator('[data-pos-unit-label]')).toHaveText(asset);
      await expect(page.locator('#pos-unit')).toHaveText(currency||asset);
    }
  }
  await page.keyboard.press('Tab');
  await page.locator('[data-key="5"]').click();
  await expect(page.locator('#pos-amount')).toHaveText('5');
  await page.locator('[data-action=pos-clear]').click();
  await expect(page.locator('.pos-generate')).toBeDisabled();
});
