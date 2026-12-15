import {test,expect} from '@playwright/test';
test.use({reducedMotion:'reduce'});
for(const width of [375,768,1280]){
  test('Mainnet has a separate real-funds workspace at '+width+'px',async({page})=>{
    await page.setViewportSize({width,height:800});
    await page.goto('/#/explore/mainnet');
    await expect(page.locator('main')).toHaveAttribute('data-view','mainnet');
    await expect(page.getByRole('heading',{name:'Stellar Mainnet'})).toBeVisible();
    await expect(page.getByText('Dinero real',{exact:true})).toBeVisible();
    await expect(page.locator('[data-action="mainnet-connect"]')).toBeVisible();
    await expect(page.locator('#mainnet-send-form button[type="submit"]')).toBeDisabled();
    await expect(page.locator('main')).not.toContainText('XLM de Testnet');
    expect(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth)).toBeLessThanOrEqual(1);
    if(width>=960){
      await page.locator('#menu-trigger').click();
      await expect(page.locator('.drawer [data-page="mainnet"]')).toHaveCount(1);
      await expect(page.locator('.drawer [data-page="mainnet"]')).toHaveAttribute('aria-current','page');
    }
  });
}
