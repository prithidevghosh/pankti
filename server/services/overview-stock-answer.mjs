// The turn classifier may recognize a simple stock read while it checks a pause.
// Keep that hint server-side. Every accepted read still checks the shop's live balances.
import {locale} from '../../shared/overview-languages.mjs';

export function stockReadHints(){
  const hints=new Map();
  const key=(shop,previous,heard)=>JSON.stringify([shop,previous || null,heard.inputLanguage,heard.transcript]);
  return {
    remember(shop,previous,heard,stock){
      if(typeof stock!=='string' || !stock.trim() || stock.length>160)return;
      if(hints.size>=256)hints.delete(hints.keys().next().value);
      hints.set(key(shop,previous,heard),{stock,expires:Date.now()+30000});
    },
    lookup(shop,previous,heard){
      const hint=hints.get(key(shop,previous,heard));
      return hint && hint.expires>Date.now()?hint.stock:null;
    },
  };
}

const units={kg:'kilogram',g:'gram',L:'liter',ml:'milliliter'};
export async function currentStockAnswer(store,shop,stock,language){
  if(!stock || !locale(language))return null;
  const {items}=await store.inventory(shop);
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
