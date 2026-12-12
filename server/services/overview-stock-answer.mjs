import {locale} from '../../shared/overview-languages.mjs';

export const stockMetrics=['inventoryCount','stockQuantity'];

const units={kg:'kilogram',g:'gram',L:'liter',ml:'milliliter'};
export async function currentStockAnswer(store,shop,stock,language){
  if(!stock || !locale(language))return null;
  const {items}=await store.inventory(shop);
  if(!items.length && stock==='*' && ['hi-IN','en-IN'].includes(language)){
    return {language,text:language==='hi-IN'?'रसोई में अभी कोई स्टॉक दर्ज नहीं है।':'No kitchen stock is recorded.',facts:[]};
  }
  const rows=stock==='*'?items:items.filter(row=>row.name.toLowerCase()===stock.toLowerCase());
  // Let the full assistant handle absent, ambiguous, large or unusual inventories.
  if(!rows.length || rows.length>12 || (stock!=='*' && rows.length!==1))return null;
  if(rows.some(row=>!Object.hasOwn(units,row.unit) || !Number.isFinite(row.quantity)))return null;
  const summary=rows.map(row=>{
    const quantity=new Intl.NumberFormat(language,{style:'unit',unit:units[row.unit],unitDisplay:'long',maximumFractionDigits:6}).format(row.quantity);
    return row.name+' — '+quantity;
  });
  const list=new Intl.ListFormat(language,{style:'long',type:'conjunction'}).format(summary);
  const text=language==='hi-IN'?'अभी रसोई में '+list+' है।':language==='en-IN'?'In the kitchen: '+list+'.':list+'.';
  return {language,text,facts:[]};
}
