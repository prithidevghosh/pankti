import {locale} from '../../shared/overview-languages.mjs';

import {stockDisplayMeasure} from '../../shared/stock-display-measure.mjs';

export const stockMetrics=['inventoryCount','stockQuantity'];

const units={kg:'kilogram',g:'gram',L:'liter',ml:'milliliter'};
export function spokenStockMeasure(row,language) {
  if(!Number.isFinite(row.quantity) || !Object.hasOwn(units,row.unit))return null;
  const {quantity,unit}=stockDisplayMeasure(row.quantity,row.unit);
  const smallUnit=unit==='g' || unit==='ml';
  // Keep a nonzero trace quantity audible, even below a tenth of a gram or ml.
  const digits=smallUnit && quantity!==0 && Math.abs(quantity)<0.1
    ? {maximumSignificantDigits:1} : {maximumFractionDigits:smallUnit?1:2};
  const number=new Intl.NumberFormat(language,{style:'unit',unit:units[unit],unitDisplay:'long',...digits}).format(quantity);
  const rounded=Number(new Intl.NumberFormat('en',{useGrouping:false,...digits}).format(quantity));
  const approximate=Math.abs(quantity-rounded)>Number.EPSILON*Math.max(1,Math.abs(quantity));
  if(approximate && language==='en-IN')return 'about '+number;
  if(approximate && language==='hi-IN')return 'लगभग '+number;
  return number;
}

export async function currentStockAnswer(store,shop,stock,language){
  if(!stock || !locale(language))return null;
  const {items}=await store.inventory(shop);
  if(!items.length && stock==='*' && ['hi-IN','en-IN'].includes(language)){
    return {language,text:language==='hi-IN'?'रसोई में अभी कोई स्टॉक दर्ज नहीं है।':'No kitchen stock is recorded.',facts:[]};
  }
  const rows=stock==='*'?items:items.filter(row=>row.name.toLowerCase()===stock.toLowerCase());
  // Let the full assistant handle absent, ambiguous, large or unusual inventories.
  if(!rows.length || rows.length>12 || (stock!=='*' && rows.length!==1))return null;
  const measures=rows.map(row=>spokenStockMeasure(row,language));
  if(measures.some(value=>value===null))return null;
  if(stock!=='*' && (language==='en-IN' || language==='hi-IN')){
    const {name}=rows[0];
    const text=language==='hi-IN' ? 'रसोई में '+measures[0]+' '+name+' है।' :
      'You have '+measures[0]+' of '+name+' left.';
    return {language,text,facts:[]};
  }
  const summary=rows.map((row,i)=>row.name+' — '+measures[i]);
  const list=new Intl.ListFormat(language,{style:'long',type:'conjunction'}).format(summary);
  const text=language==='hi-IN'?'अभी रसोई में '+list+' है।':language==='en-IN'?'In the kitchen: '+list+'.':list+'.';
  return {language,text,facts:[]};
}
