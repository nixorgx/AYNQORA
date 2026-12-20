import {spawn} from 'node:child_process';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {chromium} from '@playwright/test';
import {mockPlatform,escrowServer,ESCROW_ID} from '../tests/e2e/escrow-helpers.js';
import {makeTestPublicKey} from '../tests/e2e/helpers.js';

const root='http://127.0.0.1:5173';
const server=spawn(process.execPath,['scripts/dev-server.mjs'],{stdio:'inherit'});
let browser;
try {
  for(let i=0;i<70;i++){
    try { if((await fetch(root)).ok)break; } catch {}
    await new Promise(resolve=>setTimeout(resolve,200));
  }
  browser=await chromium.launch();
  const cases=[
    ['landing','#/'],['terms','#/terms'],...['login','register','forgot','reset'].map(x=>[x,'#/'+x]),
    ...['overview','wallet','send','receive','charge','requests','scan','transactions','card','business','profile'].map(x=>[x,'#/app/'+x]),
    ['pay-link','#/pay/'+ESCROW_ID],['pay-wallet','#/pay-wallet/'+makeTestPublicKey()],['pay-card','#/pay/AYN-1234-5678'],['escrow','#/escrow/'+ESCROW_ID],
  ];
  const sizes=[[320,568],[375,812],[390,844],[430,932],[768,1024],[1024,768],[1440,900],[1920,1080]];
  const observed=[];
  const evidence='visual-review';
  await mkdir(evidence,{recursive:true});
  for(const [width,height] of sizes){
    const page=await browser.newPage({viewport:{width,height},locale:'es-BO',reducedMotion:'reduce'});
    const errors=[];
    page.on('pageerror',error=>errors.push(error.message));
    const address=makeTestPublicKey(),payer=makeTestPublicKey(2);
    const user={id:'visual-test-user',email:'visual@example.invalid',email_confirmed_at:'2026-12-20T00:00:00Z'};
    await mockPlatform(page,{user});
    const authPage=await browser.newPage({viewport:{width,height},locale:'es-BO',reducedMotion:'reduce'});
    await mockPlatform(authPage);
    await escrowServer(page,address,payer,{amount:'123456.1234567',concept:'Pedido comercial de impresión con entrega coordinada y aceptación explícita del cliente',status:'delivered',contract_id:'C'+'D'.repeat(55),payer_address:payer});
    for(const [name,hash] of cases){
      const view=['landing','terms','login','register','forgot','reset'].includes(name)?authPage:page;
      await view.goto(root+'/'+hash);
      await view.locator('main').waitFor({state:'visible'});
      if(name==='escrow')await view.locator('.escrow-timeline').waitFor();
      if(hash.startsWith('#/app/'))await page.locator('main[data-view="'+name+'"]').waitFor();
      await view.evaluate(async()=>{await document.fonts.ready;});
      const widthInfo=await view.evaluate(()=>({w:innerWidth,scroll:document.documentElement.scrollWidth}));
      observed.push({name,width,height,overflow:widthInfo.scroll-widthInfo.w,errors:errors.splice(0)});
      if([390,1440].includes(width)||name==='escrow'||name==='landing'){
        await view.screenshot({path:evidence+'/'+width+'-'+name+'.png',animations:'disabled',fullPage:true});
      }
    }
    await page.close();
    await authPage.close();
  }
  for(const locale of ['en','pt','fr']){
    const page=await browser.newPage({viewport:{width:320,height:568},locale,reducedMotion:'reduce'});
    const errors=[];
    page.on('pageerror',error=>errors.push(error.message));
    await mockPlatform(page);
    const address=makeTestPublicKey(),payer=makeTestPublicKey(2);
    await escrowServer(page,address,payer,{status:'disputed',concept:'Pedido comercial de impresión con entrega coordinada y aceptación explícita',contract_id:'C'+'D'.repeat(55),payer_address:payer});
    await page.goto(root+'/#/');
    await page.locator('main').waitFor();
    await page.locator('#language-select, #language, #lang').first().count().then(async count=>{
      if(count)await page.locator('#language-select, #language, #lang').first().selectOption(locale);
    });
    for(const [name,hash] of cases.filter(([n])=>['landing','terms','login','escrow'].includes(n))){
      await page.goto(root+'/'+hash);
      if(name==='escrow')await page.locator('.escrow-timeline').waitFor();
      await page.evaluate(async()=>{await document.fonts.ready;});
      const result=await page.evaluate(()=>({lang:document.documentElement.lang,overflow:document.documentElement.scrollWidth-innerWidth}));
      observed.push({name,width:320,height:568,locale,...result,errors:errors.splice(0)});
      await page.screenshot({path:evidence+'/'+locale+'-'+name+'.png',animations:'disabled',fullPage:true});
    }
    await page.close();
  }
  await writeFile(evidence+'/measurements.json',JSON.stringify(observed,null,2));
  for(const record of observed.filter(r=>r.overflow>1||r.errors.length||r.locale&&r.lang!==r.locale))console.log('REVIEW',JSON.stringify(record));
  console.log('MEASURED',observed.length);
  const gallery=await browser.newPage();
  for(const file of ['1440-landing','390-landing','390-escrow','1440-overview','390-business','390-card']){
    const content=(await readFile(evidence+'/'+file+'.png')).toString('base64');
    const thumbnail=await gallery.evaluate(async ({content,file})=>{
      const img=new Image();
      img.src='data:image/png;base64,'+content;
      await img.decode();
      const canvas=document.createElement('canvas');
      const scale=img.width>700?.49:.75;
      canvas.width=img.width*scale;
      canvas.height=Math.min(img.height,img.width>700?920:960)*scale;
      canvas.getContext('2d').drawImage(img,0,0,img.width*scale,img.height*scale);
      return canvas.toDataURL('image/jpeg',.62).split(',')[1];
    },{content,file});
    for(const [i,chunk] of thumbnail.match(/.{1,7000}/g).entries())console.log('SCREEN '+file+' '+i+' '+chunk);
  }
  await gallery.close();
} finally {
  await browser?.close();
  server.kill();
}
