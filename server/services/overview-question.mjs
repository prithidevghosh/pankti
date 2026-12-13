import {currentStockAnswer,stockMetrics} from './overview-stock-answer.mjs';
import {workspaceAnswer,confirmWorkspace} from './workspace-assistant.mjs';
import {toolNames} from './shop-tool-catalog.mjs';
import {performShopAction} from './shop-actions.mjs';
import {detailKeys,operationalDetails} from './overview-operations.mjs';
import {locale,voiceLanguages} from '../../shared/overview-languages.mjs';
import {scopeReply,speakFacts} from './overview-speech.mjs';
import labels from '../locales/overview.json' with { type: 'json' };
import { z } from 'zod';
import { indiaDay, menuStatus } from '../../shared/menu-availability.mjs';
import { httpError } from '../errors.mjs';

export const ledgerDetailKeys = ['peakSalesDay','peakCollectionDay','largestReceipt','unitsSold'];
const shopFields = ['menuCount','businessName','ownerName','phone','city','gst','payee','upi'];
export const overviewMetrics = ['billedSales','collections','billCount','paidCount','paidValue','unpaidCount','partialCount','outstanding','topDish','vendorPurchases','vendorPaid','vendorDue','soldOut',...shopFields];
const planSchema = z.object({
  action:z.object({kind:z.enum(toolNames),target:z.string().trim().min(1).max(200).nullable()}).nullish(),
  stockIngredient:z.string().nullable().optional(),
  explicitBillNumber:z.number().int().positive().nullish(),
  vendorName:z.string().trim().max(160).nullish(),
  scope:z.enum(['shop','assistant','outside']).optional(),
  requestedReplyLanguage:z.string().nullable().optional(),
  courtesy:z.enum(['thanks','listening','identity','none']).optional(),
  period:z.enum(['today','yesterday','lastDays','calendar','selected','previous']), days:z.number().int(),
  start:z.iso.date().nullable(), end:z.iso.date().nullable(), language:z.string().regex(/^[a-z]{2,3}-IN$/),
  metrics:z.array(z.object({key:z.enum([...overviewMetrics,...ledgerDetailKeys,...detailKeys,...stockMetrics]), label:z.string().trim().min(1).max(120)})).max(15),
  empty:z.string().trim().max(100), clarification:z.string().trim().max(300).nullable(),
});
export const speechLanguages = new Set(Object.keys(voiceLanguages));
const money = new Set(['billedSales','collections','paidValue','outstanding','vendorPurchases','vendorPaid','vendorDue']);

export function overviewPlanInput(today,context){
  return {
    today, previousQuestion:context.previousQuestion, previousAnswer:context.previousAnswer?.text,
    previousForecastDate:context.previousAnswer?.forecastDate,
    previousBillRefs:context.previousBillRefs, previousVendorRefs:context.previousVendorRefs,
    inputLanguage:context.detectedLanguage, previousLanguage:context.previousLanguage,
    referencedMenuItems:context.previousMenuRefs?.length || 0, pendingAvailability:context.pendingAvailability,
    pendingTool:context.priorWork?.kind, priorQuestion:context.priorWork?.question, previousFacts:context.previousFacts || [],
  };
}

export async function overviewAnswer(store, understand, restaurant, transcript, selected, today=indiaDay(), context={}) {
  if(!context.splitRead && context.previousAnswer?.proposal) {
    const confirmed=await confirmWorkspace(store,understand,transcript,context);
    if(confirmed) return confirmed;
  }
  const plan = planSchema.parse(await understand('overview',transcript,overviewPlanInput(today,context)));
  if(context.splitRead && (plan.scope!=='shop' || plan.clarification ||
    (plan.action ? plan.action.kind!=='workspaceRead' : !plan.metrics.length)))
    throw httpError(409,'Please repeat the complete request.');
  const detected=locale(context.detectedLanguage);
  const previous=locale(context.previousLanguage);
  const planned=locale(plan.language);
  // A new call can start in any supported language. Only an explicit request
  // changes the voice language once a reply has established it for this call.
  const language=locale(plan.requestedReplyLanguage) || previous || detected || planned || 'en-IN';
  const copy = labels[language];
  if (plan.scope==='outside') return {language,text:scopeReply(language),facts:[]};
  if(plan.scope==='shop' && plan.action){
    if(['workspaceRead','workspaceEdit'].includes(plan.action.kind))
      return workspaceAnswer(store,understand,transcript,selected,today,language,{...context,canWrite:plan.action.kind==='workspaceEdit',
        forecastDate:plan.action.target==='previousForecast' || plan.action.target===context.previousAnswer?.forecastDate
          ? context.previousAnswer?.forecastDate : undefined,
        allowPrepExample:plan.action.kind==='workspaceRead' && plan.action.target==='prepExample'});
    if(!context.commit) throw httpError(422,'Start a conversation to record this change.');
    context.onActivity?.(plan.action.kind);
    return performShopAction(store,understand,restaurant,transcript,plan.action,language,{...context,explicitBillNumber:plan.explicitBillNumber});
  }
  if (plan.scope==='shop' && plan.clarification) return {language,text:plan.clarification,facts:[]};
  if (plan.scope==='assistant' || plan.clarification || !plan.metrics.length) return {language,text:scopeReply(language,plan.courtesy),facts:[]};
  const ago=n=>new Date(Date.parse(today+'T00:00:00Z')-n*86400000).toISOString().slice(0,10);
  let {start,end}=selected;
  if(plan.period==='previous' && context.previousFacts?.length){
    const matching=context.previousFacts.find(f=>plan.metrics.some(m=>m.key===f.key));
    const prior=matching || context.previousFacts[0];
    ({start,end}=prior);
  }
  if(plan.period==='today') start=end=today;
  if(plan.period==='yesterday') start=end=ago(1);
  if(plan.period==='lastDays') {
    if(plan.days<1 || plan.days>366) throw httpError(422,'Choose a period of 1 to 366 days.');
    start=ago(plan.days-1); end=today;
  }
  if(plan.period==='calendar') {start=plan.start;end=plan.end;}
  if (!start || !end || end < start || end > today || Date.parse(end)-Date.parse(start) >= 366*86400000)
    throw httpError(422,'Choose a past or current period of up to one year.');
  // The simple stock lookup has a single ingredient selector. Resolve comparisons
  // against actual rows so two names cannot collapse into a whole-inventory list.
  if(plan.metrics.filter(metric=>metric.key==='stockQuantity').length>1)
    return workspaceAnswer(store,understand,transcript,selected,today,language,{...context,canWrite:false});
  const requested=[...new Set(plan.metrics.map(m=>m.key))];
  const details=await operationalDetails(store,restaurant,requested,start,end,today,language,plan.vendorName,understand,context.onActivity);
  const keys=new Set(requested.filter(key=>!detailKeys.includes(key) && !stockMetrics.includes(key)));
  for(const {key,label} of plan.metrics.filter(metric=>stockMetrics.includes(metric.key))){
    context.onActivity?.('inventory');
    let text,value;
    if(key==='inventoryCount'){
      const {items}=await store.inventory(restaurant);
      value=String(items.filter(item=>item.quantity>0).length);
      text=language==='hi-IN'?'अभी रसोई में '+value+' तरह का सामान है।':language==='en-IN'?
        'There are '+value+' kinds of ingredients in stock.':label+' · '+value+'.';
    }else{
      const stock=await currentStockAnswer(store,restaurant,plan.stockIngredient || '*',language);
      if(!stock)return workspaceAnswer(store,understand,transcript,selected,today,language,{...context,canWrite:false});
      text=value=stock.text;
    }
    details.spoken.push(text);
    details.facts.push({key,label,value,start:today,end:today});
  }
  if(keys.has('unpaidCount')) keys.add('partialCount');
  const values={};
  if ([...keys].some(k=>!k.startsWith('vendor') && k!=='soldOut' && !shopFields.includes(k))) {
    context.onActivity?.('sales');
    Object.assign(values,await store.overviewFigures(restaurant,start,end,requested));
  }
  if ([...keys].some(k=>k.startsWith('vendor'))) {
    context.onActivity?.('vendors');
    const ledger=await store.vendors(restaurant);
    const events=ledger.events.filter(e=>!e.linkedPurchase && indiaDay(Date.parse(e.created))>=start && indiaDay(Date.parse(e.created))<=end);
    values.vendorPurchases=events.reduce((n,e)=>n+(e.kind==='purchase'?e.amount:0),0);
    values.vendorPaid=events.reduce((n,e)=>n+e.paid,0);
    values.vendorDue=ledger.balances.reduce((n,b)=>n+Math.max(0,b.due),0);
  }
  if(keys.has('soldOut')){
    context.onActivity?.('menuAvailability');
    const {soldOut:disabled}=menuStatus(await store.menuFor(restaurant),today);
    values.soldOut=disabled.map(i=>[i.name,i.variant].filter(Boolean).join(' '));
    details.menuRefs.push(...disabled.map(i=>i.id));
  }
  if(keys.has('menuCount')){
    context.onActivity?.('menuAvailability');
    values.menuCount=(await store.menuFor(restaurant)).length;
  }
  const shop=context.shop;
  if(shop){
    Object.assign(values,{businessName:shop.name,city:shop.city,gst:(shop.gstBps||0)/100+'%',payee:shop.payee,
      upi:shop.qr ? new URL(shop.qr).searchParams.get('pa') : null});
    if(keys.has('ownerName') || keys.has('phone')){
      context.onActivity?.('profile');
      const profile=await store.accountDetails(context.uid);
      Object.assign(values,{ownerName:profile.name,phone:profile.phone});
    }
  }
  const currency=new Intl.NumberFormat(language,{style:'currency',currency:'INR',minimumFractionDigits:0,maximumFractionDigits:2});
  for (const key of requested.filter(key => ledgerDetailKeys.includes(key))) {
    keys.delete(key);
    const label = plan.metrics.find(metric => metric.key === key).label;
    let value;
    if (key === 'unitsSold') value = new Intl.NumberFormat(language).format(values[key]);
    else {
      const {dates,amount} = values[key];
      const format = new Intl.DateTimeFormat(language,{day:'numeric',month:'long',year:'numeric',timeZone:'UTC'});
      const winners = dates.map(date => format.format(new Date(date)));
      value = winners.length ? new Intl.ListFormat(language).format(winners) + ' · ' + currency.format(amount/100) : copy.empty;
    }
    details.facts.push({key,label,value,start,end,...(values[key]?.dates && {dates:values[key].dates})});
    details.spoken.push(label + ' — ' + value + '.');
  }
  const facts=Array.from(keys,key=>{
    let value=values[key] ?? copy.empty;
    if(money.has(key)) value=currency.format(value/100);
    else if(key==='topDish') value=value.length ? value.map(r=>r.name+' × '+r.quantity).join(', ') : copy.empty;
    else if(key==='soldOut') value=value.join(', ') || copy.empty;
    else value=String(value);
    const current=key==='soldOut'||key==='vendorDue'||shopFields.includes(key);
    return {key,label:copy[key],value,start:current?today:start,end:current?today:end};
  });
  const report=[speakFacts(facts,values,language,today),...details.spoken].filter(Boolean).join(' ');
  const text=plan.courtesy==='identity' ? scopeReply(language,'identity')+' '+report : report;
  return {language,text,facts:[...facts,...details.facts],sections:details.sections,billRefs:details.billRefs,vendorRefs:details.vendorRefs,menuRefs:details.menuRefs};
}
