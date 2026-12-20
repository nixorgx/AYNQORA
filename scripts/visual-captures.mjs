import {spawn} from 'node:child_process';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {chromium} from '@playwright/test';
import {mockPlatform,mockPayerAccount,escrowServer,ESCROW_ID} from '../tests/e2e/escrow-helpers.js';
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
    ['pay-link','#/pay/'+ESCROW_ID],['pay-wallet','#/pay-wallet/'+makeTestPublicKey()],['pay-card','#/pay/AYN-1234567890ABCDEF1234'],['escrow','#/escrow/'+ESCROW_ID],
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
    await page.route('**/config.js', route=>route.fulfill({contentType:'text/javascript',body:`
      window.AYNQORA_CONFIG={supabaseUrl:'https://e2e-project.supabase.co',supabasePublishableKey:'sb_publishable_${'e'.repeat(30)}'};
      const create=window.supabase.createClient;
      window.supabase.createClient=(...args)=>{
        const client=create(...args);
        const from=client.from, rpc=client.rpc;
        const wallet=${JSON.stringify(address)};
        const business=${JSON.stringify(payer)};
        const card={public_id:'AYN-1234567890ABCDEF1234',wallet_address:wallet,network:'testnet',issued_at:'2026-12-20T00:00:00Z',theme:'original'};
        client.from=(table)=>{
          if(!['ayn_wallets','ayn_businesses','ayn_virtual_cards'].includes(table))return from(table);
          const rows=table==='ayn_wallets'?[{public_key:wallet,verified_at:'2026-12-20T00:00:00Z'}]:
            table==='ayn_businesses'?[{business_name:'Café Andino',category:'food',description:'Ejemplo visual',wallet_address:business,verified_at:'2026-12-20T00:00:00Z'}]:[card];
          const chain=new Proxy({}, {get:(_target,key)=>key==='then'?resolve=>resolve({data:rows,error:null}):
            key==='maybeSingle'?async()=>({data:rows[0],error:null}):()=>chain});
          return chain;
        };
        client.rpc=(name,...params)=>name==='resolve_ayn_virtual_card'?Promise.resolve({data:[card],error:null}):rpc(name,...params);
        return client;
      };
    `}));
    await mockPayerAccount(page,address,{usdc:'12343.4567890'});
    await mockPayerAccount(page,payer,{usdc:'100.0000000'});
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
      if(name==='business')await view.locator('#business-escrow-form').waitFor({timeout:5000});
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
