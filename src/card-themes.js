export const CARD_THEMES=Object.freeze([
  Object.freeze({id:'original',name:'Original',description:'Azul profundo y turquesa'}),
  Object.freeze({id:'ocean',name:'Océano',description:'Ondas turquesa con reflejos dorados'}),
  Object.freeze({id:'pearl',name:'Perla',description:'Marfil elegante con detalles teal'}),
  Object.freeze({id:'aurora',name:'Aurora',description:'Azul nocturno con luces violetas'}),
  Object.freeze({id:'onyx',name:'Ónix',description:'Grafito oscuro y acentos metálicos'}),
  Object.freeze({id:'emerald',name:'Esmeralda',description:'Verde profundo y oro sutil'}),
]);

const VALID_THEMES=new Set(CARD_THEMES.map(theme=>theme.id));

export function isCardTheme(value) {
  return typeof value==='string'&&VALID_THEMES.has(value);
}

export function normalizeCardTheme(value) {
  return isCardTheme(value)?value:'original';
}

export function cardThemeInfo(value) {
  return CARD_THEMES.find(theme=>theme.id===normalizeCardTheme(value));
}
