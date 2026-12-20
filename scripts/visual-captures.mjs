import {spawn} from 'node:child_process';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {chromium} from '@playwright/test';
import {mockPlatform,mockPayerAccount,escrowServer,ESCROW_ID} from '../tests/e2e/escrow-helpers.js';
import {makeTestPublicKey,stubHorizon} from '../tests/e2e/helpers.js';

const root='http://127.0.0.1:5173';
const mainSelector=mode=>'main[data-view="'+(mode==='quick'?'charge':'requests')+'"]';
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
  const overrides=await readFile(new URL('./candidate-interface.css',import.meta.url),'utf8').catch(()=>null);
  const overridesApp=await readFile(new URL('./candidate-app.js',import.meta.url),'utf8').catch(()=>null);
  const overridesPos=await readFile(new URL('./candidate-pos.js',import.meta.url),'utf8').catch(()=>null);
  const baseStyle=await readFile(new URL('./candidate-styles.css',import.meta.url),'utf8').catch(()=>null);
  const candidate=async page=>{
    for(const [path,body,contentType] of [
      ['interface.css',overrides,'text/css'],['styles.css',baseStyle,'text/css'],
      ['app.js',overridesApp,'text/javascript'],['pos-view.js',overridesPos,'text/javascript'],
    ])if(body)await page.route('**/src/'+path,r=>r.fulfill({contentType,body}));
  };
  const modes=[];
  const evidence='visual-review';
  await mkdir(evidence,{recursive:true});
  for(const version of (overrides?['antes','despues']:['antes'])) {
  const folder=evidence+'/'+version;
  await mkdir(folder,{recursive:true});
  for(const [width,height] of sizes){
    const page=await browser.newPage({viewport:{width,height},locale:'es-BO',reducedMotion:'reduce'});
    const errors=[];
    page.on('pageerror',error=>errors.push(error.message));
    const address=makeTestPublicKey(),payer=makeTestPublicKey(2);
    const user={id:'visual-test-user',email:'visual@example.invalid',email_confirmed_at:'2026-12-20T00:00:00Z'};
    await mockPlatform(page,{user});
    if(version==='despues')await candidate(page);
    await page.unroute(/https:\/\/(cdn\.jsdelivr\.net|unpkg\.com)\/.*/);
    await page.route(/https:\/\/(cdn\.jsdelivr\.net|unpkg\.com)\/.*/,r=>/\/qrcodejs@/.test(r.request().url())?r.continue():r.abort());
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
        client.rpc=(name,...params)=>{
          if(name==='resolve_ayn_virtual_card')return Promise.resolve({data:[card],error:null});
          if(name==='ayn_public_request')return Promise.resolve({data:[{business_name:'Café Andino',wallet_address:business,
            wallet_verified:true,asset_code:'XLM',asset_issuer:'',amount:'12345.1234567',memo:'PRUEBA-42',concept:'Pedido de impresión para la demostración de AYNQORA',status:'pending',expires_at:'2099-01-01T00:00:00Z',network:'testnet'}],error:null});
          return rpc(name,...params);
        };
        return client;
      };
    `}));
    await mockPayerAccount(page,address,{usdc:'12343.4567890'});
    await mockPayerAccount(page,payer,{usdc:'100.0000000'});
    const authPage=await browser.newPage({viewport:{width,height},locale:'es-BO',reducedMotion:'reduce'});
    await mockPlatform(authPage);
    if(version==='despues')await candidate(authPage);
    await escrowServer(page,address,payer,{amount:'123456.1234567',concept:'Pedido comercial de impresión con entrega coordinada y aceptación explícita del cliente',status:'delivered',contract_id:'C'+'D'.repeat(55),payer_address:payer});
    for(const [name,hash] of cases){
      const view=['landing','terms','login','register','forgot','reset'].includes(name)?authPage:page;
      await view.goto(root+'/'+hash);
      await view.locator('main').waitFor({state:'visible'});
      if(name==='escrow')await view.locator('.escrow-timeline').waitFor();
      if(hash.startsWith('#/app/'))await page.locator('main[data-view="'+name+'"]').waitFor();
      await view.evaluate(async()=>{await document.fonts.ready;});
      if(name==='business')await view.locator('#business-escrow-form').waitFor({timeout:5000});
      if(name==='pay-link')await view.locator('.pay-amount').waitFor({timeout:5000});
      if(name==='card' && width===390)await view.locator('#ayn-card-theme-trigger').click();
      const widthInfo=await view.evaluate(()=>({w:innerWidth,scroll:document.documentElement.scrollWidth}));
      observed.push({version,name,width,height,overflow:widthInfo.scroll-widthInfo.w,errors:errors.splice(0)});
      if([390,1440].includes(width)||name==='escrow'||name==='landing'){
        await view.screenshot({path:folder+'/'+width+'-'+name+'.png',animations:'disabled',fullPage:true});
      }
    }
    await page.goto(root+'/#/app/charge');
    await page.locator('[data-charge-mode="quick"]').waitFor();
    for(const mode of ['quick','requests']){
      await page.locator('[data-charge-mode="'+mode+'"]').click();
      await page.locator('main[data-view="'+(mode==='quick'?'charge':'requests')+'"]').waitFor();
      await page.locator('[data-charge-mode="'+mode+'"][aria-current="page"]').waitFor();
      await page.evaluate(async()=>{await document.fonts.ready;});
      const bounds=await page.evaluate(()=>{
        const rect=selector=>{const r=document.querySelector(selector).getBoundingClientRect();return [r.x,r.y,r.width,r.height].map(x=>Math.round(x*100)/100)};
        return {title:rect('main h1'),nav:rect('.charge-mode-nav'),main:rect('main .container'),scroll:document.documentElement.scrollWidth-innerWidth};
      });
      modes.push({version,width,mode,...bounds});
      if(mode==='quick'){
        await page.locator('[data-key="1"]').click();
        await page.locator('[data-key="2"]').click();
      }
      if([390,1440].includes(width))await page.screenshot({path:folder+'/'+width+'-'+mode+'-switch.png',animations:'disabled',fullPage:true});
    }
    if([390,1440].includes(width)){
      await page.locator('#menu-trigger').click();
      await page.locator('.drawer').waitFor();
      await page.screenshot({path:folder+'/'+width+'-menu.png',animations:'disabled'});
      await page.keyboard.press('Escape');
      await page.locator('.drawer').waitFor({state:'detached'});
      await stubHorizon(authPage);
      await authPage.unroute(/https:\/\/(cdn\.jsdelivr\.net|unpkg\.com)\/.*/);
      await authPage.route(/https:\/\/(cdn\.jsdelivr\.net|unpkg\.com)\/.*/,r=>/\/qrcodejs@/.test(r.request().url())?r.continue():r.abort());
      await authPage.evaluate(address=>localStorage.setItem('aynqora.testnet.workspace.v1',
        JSON.stringify({address,requests:[],business:null})),address);
      await authPage.goto(root+'/#/explore/charge');
      await authPage.reload();
      await authPage.locator('[data-key="1"]').click();
      await authPage.locator('[data-action="pos-generate"]').click();
      await authPage.locator('#pos-overlay').waitFor();
      const qr = await authPage.locator('#pos-qr img:visible, #pos-qr canvas:visible').first().waitFor({timeout:6500}).then(()=>true,()=>false);
      console.log('QR overlay',version,width,qr ? 'rendered' : 'fallback');
      await authPage.screenshot({path:folder+'/'+width+'-qr-overlay.png',animations:'disabled'});
    }
    await page.close();
    await authPage.close();
  }
  for(const locale of ['en','pt','fr']){
    const page=await browser.newPage({viewport:{width:320,height:568},locale,reducedMotion:'reduce'});
    const errors=[];
    page.on('pageerror',error=>errors.push(error.message));
    await mockPlatform(page);
    if(version==='despues')await candidate(page);
    const address=makeTestPublicKey(),payer=makeTestPublicKey(2);
    await escrowServer(page,address,payer,{status:'disputed',concept:'Pedido comercial de impresión con entrega coordinada y aceptación explícita',contract_id:'C'+'D'.repeat(55),payer_address:payer});
    await page.goto(root+'/#/');
    await page.locator('main').waitFor();
    await page.locator('#language-select, #language, #lang').first().count().then(async count=>{
      if(count)await page.locator('#language-select, #language, #lang').first().selectOption(locale);
    });
    for(const [name,hash] of [...cases.filter(([n])=>['landing','terms','login','escrow'].includes(n)),['quick','#/explore/charge'],['requests','#/explore/requests']]){
      await page.goto(root+'/'+hash);
      if(['quick','requests'].includes(name))await page.locator(mainSelector(name)).waitFor();
      if(name==='escrow')await page.locator('.escrow-timeline').waitFor();
      await page.evaluate(async()=>{await document.fonts.ready;});
      const result=await page.evaluate(()=>({lang:document.documentElement.lang,overflow:document.documentElement.scrollWidth-innerWidth}));
      observed.push({version,name,width:320,height:568,locale,...result,errors:errors.splice(0)});
      await page.screenshot({path:folder+'/'+locale+'-'+name+'.png',animations:'disabled',fullPage:true});
    }
    await page.close();
  }
  }
  await writeFile(evidence+'/charge-layout.json',JSON.stringify(modes,null,2));
  for(const version of new Set(modes.map(m=>m.version)))for(const [width] of sizes){
    const [a,b]=modes.filter(m=>m.version===version&&m.width===width);
    const delta=(x,y)=>x.map((v,i)=>Math.round((v-y[i])*100)/100);
    console.log('CHARGE',version,width,JSON.stringify({title:delta(a.title,b.title),nav:delta(a.nav,b.nav),overflow:[a.scroll,b.scroll]}));
  }
  await writeFile(evidence+'/measurements.json',JSON.stringify(observed,null,2));
  for(const record of observed.filter(r=>r.overflow>1||r.errors.length||r.locale&&r.lang!==r.locale))console.log('REVIEW',JSON.stringify(record));
  console.log('MEASURED',observed.length);
  const gallery=await browser.newPage();
  for(const file of ['1440-quick-switch','1440-requests-switch','390-quick-switch','390-requests-switch','1440-landing','390-landing','390-escrow','1440-escrow','1440-overview','390-business','390-card','390-pay-link','390-menu','390-qr-overlay'].map(name=>(overrides?'despues/':'antes/')+name)){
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
    for(const [i,chunk] of thumbnail.match(/.{1,7000}/g).entries())console.log('SCREEN '+file.split('/').pop()+' '+i+' '+chunk);
  }
  await gallery.close();
} finally {
  await browser?.close();
  server.kill();
}
