import test from 'node:test';
import assert from 'node:assert/strict';
import { i18n, LOCALES } from '../src/locale.js';

// Browser-like text and accessibility attribute fixture. No real network or payment actions.
function decode(s){
  const entities={aacute:'á',eacute:'é',iacute:'í',oacute:'ó',uacute:'ú',ntilde:'ñ',middot:'·',nbsp:' ',amp:'&',quot:'"',lt:'<',gt:'>'};
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi,(m,k)=>k[0]==='#'?String.fromCodePoint(k[1].toLowerCase()==='x'?parseInt(k.slice(2),16):parseInt(k.slice(1),10)):(entities[k]||m));
}
function fixture(){
  const listeners={},storage=new Map();
  const toast={textContent:'',classList:{add(){},remove(){}}};
  const app={
    nodes:[],elements:[],
    set innerHTML(html){
      this.nodes=[];this.elements=[];let last=0;
      for(const m of html.matchAll(/<(?:[^>"']|"[^"]*"|'[^']*')*>/g)){
        if(m.index>last)this.nodes.push({nodeValue:decode(html.slice(last,m.index)),parentElement:{tagName:'SPAN'}});
        const attrs={};
        for(const attr of m[0].matchAll(/\b(placeholder|aria-label|title|alt)="([^"]*)"/g))attrs[attr[1]]=decode(attr[2]);
        if(Object.keys(attrs).length)this.elements.push({attrs,getAttribute:k=>attrs[k],setAttribute:(k,v)=>{attrs[k]=v;}});
        last=m.index+m[0].length;
      }
    },
    querySelectorAll(){return this.elements;}
  };
  globalThis.document={
    documentElement:{},body:{classList:{toggle(){}}},
    querySelector:q=>q==='#app'?app:q==='#toast'?toast:null,
    createTreeWalker(root){let i=0;return {nextNode:()=>root.nodes[i++]};},
    addEventListener:(name,fn)=>{listeners[name]=fn;}
  };
  globalThis.location={hash:'#/',origin:'https://aynqora.vercel.app',pathname:'/'};
  globalThis.window={AYNQORA_CONFIG:{},location:globalThis.location,scrollTo(){},addEventListener:(name,fn)=>{listeners[name]=fn;}};
  globalThis.localStorage={getItem:k=>storage.get(k)||null,setItem:(k,v)=>storage.set(k,v),removeItem:k=>storage.delete(k)};
  return {app,listeners};
}
test('changing the language translates every public and guest route and the card gallery',async()=>{
  const {app,listeners}=fixture();
  await import('../src/app.js');
  const pages=[
    ['#/','Tus pagos,'],['#/login','Bienvenido de nuevo'],['#/register','Crea tu cuenta'],
    ['#/forgot','Recuperar contraseña'],['#/reset','Establecer nueva contraseña'],['#/terms','Términos y condiciones'],
    ['#/explore/overview','Tu espacio financiero'],['#/explore/receive','Recibir con QR'],
    ['#/explore/requests','Solicitudes de pago'],['#/explore/send','Enviar un pago'],
    ['#/explore/scan','Pagar con QR'],['#/explore/transactions','Movimientos'],
    ['#/explore/wallet','Tu cuenta en Stellar'],['#/explore/business','Mi comercio'],
    ['#/explore/card','DECIDE TU DISEÑO'],['#/pay/INVALID','El enlace de pago no es válido'],['#/pay/AYN-INVALID','Este número AYNQORA no es válido.'],
    ['#/pay-wallet/INVALID','La dirección del QR no es válida.']
  ];
  for(const [route,phrase] of pages){
    globalThis.location.hash=route;listeners.hashchange();
    await new Promise(resolve=>setImmediate(resolve));
    for(const lang of LOCALES){
      listeners.change({target:{id:'language-select',value:lang}});
      const nodes=app.nodes.map(n=>n.nodeValue.trim());
      assert.ok(nodes.includes(i18n(phrase,lang)),route+' '+lang+' '+phrase);
      assert.equal(globalThis.document.documentElement.lang,lang);
      const label=app.elements.find(el=>el.attrs['aria-label']===i18n('Abrir menú',lang));
      if(['#/login','#/register','#/forgot','#/reset','#/explore/business'].includes(route)){
        assert.equal(label,undefined);
        assert.ok(nodes.includes(i18n('Términos y condiciones',lang)));
      }else assert.ok(label,route+' '+lang+' menu accessibility label');
      if(route.endsWith('/scan')){
        for(const phrase of ['Conversión BOB / XLM','Pagar QR con XLM','Comprar XLM con BOB','Calcular conversión','Probar QR de ejemplo'])assert.ok(nodes.includes(i18n(phrase,lang)),lang+' '+phrase);
      }
      if(route==='#/terms'){
        for(const phrase of ['Alcance y red de prueba','Billeteras y seguridad','Transferencias y comprobantes','Tarjeta virtual e identidad','Datos personales y privacidad','Acceso público y herramientas'])assert.ok(nodes.includes(i18n(phrase,lang)),lang+' '+phrase);
      }
      if(route.startsWith('#/explore/'))assert.ok(!nodes.includes(i18n('Stellar Testnet · acceso público.',lang)));
      if(route.endsWith('/business')){
        assert.ok(nodes.includes(i18n('CONFIGURA TU NEGOCIO',lang)));
        assert.ok(!nodes.includes(i18n('Nuevo cobro',lang)));
        const action={dataset:{action:'business-profile'}};
        await listeners.click({target:{closest:selector=>selector==='[data-action]'?action:null}});
        for(const phrase of ['Nombre del negocio','Tipo de negocio','Dirección Stellar del negocio','Activar mi negocio']){
          assert.ok(app.nodes.some(n=>n.nodeValue.trim()===i18n(phrase,lang)),lang+' '+phrase);
        }
        // Reset first-run form between language checks by entering a new guest session.
        globalThis.location.hash='#/';listeners.hashchange();
        globalThis.location.hash=route;listeners.hashchange();
        await new Promise(resolve=>setImmediate(resolve));
      }
      if(route.endsWith('/card')){
        const node={dataset:{action:'toggle-card-themes'}};
        await listeners.click({target:{closest:selector=>selector==='[data-action]'?node:null}});
        assert.ok(app.nodes.some(n=>n.nodeValue.trim()===i18n('Elige tu diseño',lang)));
        assert.ok(app.nodes.some(n=>n.nodeValue.trim()===i18n('TARJETA VIRTUAL',lang)));
        await listeners.click({target:{closest:selector=>selector==='[data-action]'?node:null}});
      }
    }
  }
});
