import test from 'node:test';
import assert from 'node:assert/strict';
import { LOCALES, i18n, localeTag, applyLanguage, errorMessage } from '../src/locale.js';
import { extraEntries } from '../src/locale-extra.js';
import { formatAmount, formatDate } from '../src/utils.js';

test('complete additional catalog has four nonempty languages and resolves all entries',()=>{
  assert.ok(extraEntries.length>=300);
  for(const row of extraEntries){
    assert.equal(row.length,4);
    for(let i=0;i<LOCALES.length;i++){
      assert.ok(row[i].trim(),row[0]+' '+LOCALES[i]);
      assert.equal(i18n(row[0],LOCALES[i]),row[i],row[0]+' '+LOCALES[i]);
    }
  }
});
test('dynamic UI strings preserve payment identifiers and numeric values',()=>{
  const address='G'+'A'.repeat(55);
  assert.equal(i18n('Hola, Nicolas','en'),'Hello, Nicolas');
  assert.equal(i18n('Cuenta: '+address,'pt'),'Conta: '+address);
  assert.equal(i18n('7 registradas','fr'),'7 enregistrées');
  assert.equal(i18n('25 movimientos consultados','en'),'25 transactions retrieved');
  assert.equal(i18n('USD · activo emitido','pt'),'USD · ativo emitido');
  assert.equal(i18n('No se pudo consultar Stellar (503).','en'),'Could not query Stellar (503).');
  assert.equal(i18n('Enviar 12.50 XLM de Testnet a '+address+'? Debes confirmar la firma en Varial.','en'),'Send 12.50 Testnet XLM to '+address+'? You must confirm the signature in Varial.');
  assert.equal(i18n(address,'fr'),address);
  assert.equal(i18n('AYN-ABC123','pt'),'AYN-ABC123');
});
test('error normalization and unknown provider errors use localizable messages',()=>{
  assert.equal(errorMessage(new Error('Invalid login credentials')),'Credenciales incorrectas.');
  assert.equal(i18n(errorMessage(new Error('Email not confirmed')),'fr'),'Confirmez votre adresse e-mail avant de vous connecter.');
  assert.equal(errorMessage(new Error('unexpected vendor detail'),'No se pudo cargar tu tarjeta.'),'No se pudo cargar tu tarjeta.');
  assert.equal(i18n(errorMessage(new Error('La sesion no es valida. Vuelve a iniciar sesion.')),'en'),'Your session is invalid. Sign in again.');
});
test('DOM translation covers text, alt, aria-label, title, placeholders and respects user content',()=>{
  const nodes=[
    {nodeValue:'  Envía con control  ',parentElement:{tagName:'H3'}},
    {nodeValue:'No se pudo copiar. Selecciona el texto manualmente.',parentElement:{tagName:'P'}},
    {nodeValue:'Cobro',parentElement:{tagName:'STRONG',closest:()=>true}},
    {nodeValue:'AYN-ABC123',parentElement:{tagName:'CODE'}}
  ];
  const attrs={'alt':'Isotipo original de AYNQORA','aria-label':'Abrir menú','title':'Ver transaccion en Stellar Expert','placeholder':'Ej. Compra'};
  const element={getAttribute:key=>attrs[key],setAttribute:(key,value)=>{attrs[key]=value;}};
  const root={querySelectorAll:()=>[element]};
  const previous=globalThis.document;
  globalThis.document={documentElement:{},querySelector:()=>null,createTreeWalker(){let i=0;return {nextNode:()=>nodes[i++]};}};
  try{
    applyLanguage(root,'en');
    assert.equal(globalThis.document.documentElement.lang,'en');
    assert.equal(nodes[0].nodeValue,'  Send with confidence  ');
    assert.equal(nodes[1].nodeValue,'Could not copy. Select the text manually.');
    assert.equal(nodes[2].nodeValue,'Cobro');
    assert.equal(nodes[3].nodeValue,'AYN-ABC123');
    assert.deepEqual(attrs,{alt:'Original AYNQORA logo','aria-label':'Open menu',title:'View transaction on Stellar Expert',placeholder:'E.g. Purchase'});
  }finally{globalThis.document=previous;}
});
test('dates and amounts respect the four locale tags without altering stored values',()=>{
  const amount='1234.50',date='2026-12-10T12:00:00Z';
  for(const locale of LOCALES){
    const tag=localeTag(locale);
    assert.equal(formatAmount(amount,2,7,tag),new Intl.NumberFormat(tag,{minimumFractionDigits:2,maximumFractionDigits:7}).format(Number(amount)));
    assert.equal(formatDate(date,tag),new Intl.DateTimeFormat(tag,{day:'2-digit',month:'short',hour:'2-digit',minute:'2-digit'}).format(new Date(date)));
  }
});
