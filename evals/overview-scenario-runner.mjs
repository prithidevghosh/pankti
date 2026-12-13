// node --env-file=.env evals/overview-scenario-runner.mjs [--audio] [case-id ...]
// Real hosted providers, local disposable Mongo, synthetic fixtures. Set PANKTI_QA_REPORT to retain JSON.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {writeFile} from 'node:fs/promises';
import {createApp} from '../server/app.mjs';
import {testDatabase} from '../server/test-database.mjs';
import {readOverviewAloud} from '../server/providers.mjs';
import {indiaDay} from '../shared/menu-availability.mjs';
import {overviewScenarios} from './overview-scenarios.mjs';

import {seedVoiceForecast} from './forecast-voice-fixture.mjs';
import {forecastVoiceScenarios} from './forecast-voice-scenarios.mjs';

const today = indiaDay();
const audio = process.argv.includes('--audio');
const ids = process.argv.slice(2).filter(arg=>!['--audio','--forecast'].includes(arg));
const pool = process.argv.includes('--forecast') ? forecastVoiceScenarios(today) : overviewScenarios(today);
const scenarios = pool.filter(c=>!ids.length || ids.includes(c.id));
assert.ok(scenarios.length && (!ids.length || ids.length===scenarios.length),'Unknown case ID');
const cleanup = [];
const {name,db} = await testDatabase({after:f=>cleanup.push(f)});
const {app,close} = await createApp({database:name,verify:async token=>token});
const server = app.listen(0,'127.0.0.1');
await new Promise(resolve=>server.once('listening',resolve));
const origin = 'http://127.0.0.1:'+server.address().port+'/api';
const at = offset=>new Date(Date.parse(today+'T10:00:00+05:30')-offset*86400000).toISOString();

function client(id) {
  return async(path,body,method) => {
    const multipart=body instanceof FormData;
    const res=await fetch(origin+path,{method:method || (body?'POST':'GET'),
      headers:{authorization:'Bearer '+id,...(body && !multipart && {'content-type':'application/json'})},
      body:multipart?body:JSON.stringify(body),signal:AbortSignal.timeout(90000)});
    const data=await res.json();
    assert.ok(res.ok,res.status+' '+JSON.stringify(data));
    return data;
  };
}

async function seed(api,scenario) {
  const {group}=scenario;
  const {restaurant:{id}}=await api('/workspace',{name:'Scenario Kitchen',city:'Delhi'});
  const {menu}=await api('/menu',[['Tea',20],['Dosa',100],['Paneer',180]].map(([name,rupees])=>({name,variant:'',category:'Kitchen',price:rupees*100})));
  const dish=name=>menu.find(i=>i.name===name);
  await api('/menu/availability',[{item:dish('Paneer').id,available:false}],'PUT');
  const bill=(number,offset,item,quantity,receipts)=>{
    const entry=dish(item);
    const movements=receipts.map(([days,amount,method])=>({at:at(days),amount:amount*100,method}));
    const total=entry.price*quantity, received=movements.reduce((sum,m)=>sum+m.amount,0);
    return {_id:randomUUID(),request:randomUUID(),restaurant:id,number,created:at(offset),total,received,
      method:movements.at(-1)?.method || null,paid:received===total?movements.at(-1).at:null,movements,
      lines:[{name:item,item:entry.id,variant:'',price:entry.price,quantity}]};
  };
  await db.collection('bills').insertMany([bill(1,0,'Tea',2,[[0,40,'cash']]),bill(2,0,'Dosa',1,[[0,30,'upi']]),
    bill(3,1,'Dosa',4,[[1,150,'cash'],[0,250,'upi']]),bill(4,6,'Tea',1,[]),bill(5,8,'Tea',5,[[8,100,'cash']])]);
  if (group==='dated-forecast' || (group==='forecast-voice' && !scenario.noForecast))
    await seedVoiceForecast(db,id,menu,today,{tickets:!scenario.noTickets,savingsHistory:scenario.savingsHistory});
  await api('/inventory/entries',{request:randomUUID(),version:0,mode:'count',source:'manual',lines:[
    {name:'Rice',unit:'kg',quantity:12.5},{name:'Oil',unit:'L',quantity:2},...(group==='measures'?[{name:'Baking powder',unit:'g',quantity:35.346},{name:'Vanilla extract',unit:'ml',quantity:87.654}]:[])]});
  await api('/vendors',{request:randomUUID(),entries:[{kind:'purchase',vendor:'Sonu',amount:20000,note:'Rice'},
    {kind:'purchase',vendor:'Meera',amount:8000,note:'Oil'},{kind:'payment',vendor:'Sonu',amount:5000,note:'Part payment'}]});
  const {balances}=await api('/vendors');
  assert.equal(balances.find(v=>v.vendor==='Sonu').due,15000,'Fixture balance');
  return id;
}

const domains=['restaurants','bills','menu','inventory_items','inventory_entries','vendor_events','whatsapp_staff','phrases'];
async function snapshot(id) {
  return Object.fromEntries(await Promise.all(domains.map(async key=>[key,await db.collection(key)
    .find(key==='restaurants'?{_id:id}:{restaurant:id}).sort({_id:1}).toArray()])));
}

function check(answer, expected, saved, after, fixtures) {
  assert.ok(answer.text?.trim(),'No reply text');
  const {facts, words, absent,rows}=expected;
  for(const [key,value] of Object.entries(facts || {})){
    const f=answer.facts.find(f=>f.key===key);
    assert.ok(f,'Missing evidence for '+key);
    if(typeof value==='number'){
      const normalized=f.value.replaceAll(',','');
      if(f.dates)assert.ok(normalized.endsWith('₹'+value),key+' returned '+f.value);
      else assert.equal(Number(normalized.replace('₹','')),value,key);
      const canonical=answer.text.replaceAll(',','');
      const amountFact=['billedSales','collections','paidValue','outstanding','vendorDue','peakSalesDay','peakCollectionDay','largestReceipt'].includes(key);
      const sayNumber=new RegExp('(?:^|[^0-9])'+value+'(?:[^0-9]|$)').test(canonical);
      const zero=value===0 && /zero|nothing|no |any bills|कोई|शून्य/i.test(canonical);
      const one=value===1 && /one|एक/i.test(canonical);
      if(amountFact)assert.ok(canonical.includes('₹'+value) || zero,'Money missing from spoken answer: '+key);
      else assert.ok(sayNumber || zero || one,'Count missing from spoken answer: '+key);
    }else {assert.ok(f.value.includes(value),key+' returned '+f.value);assert.ok(answer.text.includes(value),'Item missing from spoken answer');}
    if(expected.start)assert.equal(f.start,expected.start);
    if(expected.end)assert.equal(f.end,expected.end);
    if(expected.winning)assert.ok(f.dates?.includes(expected.winning),'Wrong winning date');
  }
  if(expected.brief) assert.ok(answer.text.trim().split(/\s+/u).length<=28 && !answer.text.includes('\n'), 'Expected a short spoken answer: '+answer.text);
  for(const term of words||[])assert.match(answer.text,new RegExp(term,'iu'));
  for(const term of absent||[])assert.doesNotMatch(answer.text,new RegExp(term,'iu'));
  if(rows){const section=answer.sections?.find(s=>s.key===rows[0]);assert.equal(section?.rows.length,rows[2]);assert.ok(section.rows.join(' ').includes(rows[1]));}
  if(expected.staff)assert.ok(after.whatsapp_staff.some(s=>s.phone===expected.staff && s.name==='Maya') && answer.changed);
  if(expected.upi){assert.equal(new URL(after.restaurants[0].qr).searchParams.get('pa'),expected.upi);assert.ok(answer.changed);}
  if(expected.declined)assert.ok(!answer.changed && !saved.answer.proposal && /cancel|won.t|unchanged|no change|kept|not chang/i.test(answer.text));
  if(expected.vendorDue!==undefined){assert.equal(fixtures.vendorBalance,expected.vendorDue*100);assert.ok(answer.changed);}
  if(expected.tab)assert.equal(answer.openTab,expected.tab);
  if(expected.prepTop){assert.ok(fixtures.topDish.some(d=>answer.text.includes(d)),'Wrong prep ranking');assert.match(answer.text,/demo|example/i);}
  if(expected.proposal){assert.equal(saved.answer.proposal?.op,expected.proposal);assert.ok(!answer.changed);}
  if(expected.draft)assert.equal(answer.work?.lines?.[0]?.quantity,expected.draft);
  if(expected.stockKg!==undefined){
    const rice=after.inventory_items.find(i=>i.name==='Rice');
    assert.equal(rice.quantity*(rice.unit==='g'?.001:1),expected.stockKg);assert.ok(answer.changed);
  }
  if(expected.received){assert.equal(after.bills.find(b=>b.number===2).received,expected.received);assert.ok(answer.changed);}
  if(expected.off)assert.equal(after.menu.find(m=>m.name===expected.off).soldOutDay,today);
  if(expected.redirect || expected.unavailable){assert.ok(!answer.changed && !answer.facts?.length);assert.doesNotMatch(answer.text,/Paris|पेरिस|₹/i);}
}

async function run(c) {
  const api=client(c.id), id=await seed(api,c);
  let previousId,answer,heard;
  async function ask(question,expected) {
    const before=await snapshot(id);
    const turnId=randomUUID();
    let transcript=question,language;
    if(audio){
      language=/[\u0900-\u097f]/u.test(question)?'hi-IN':'en-IN';
      const bytes=Buffer.from(await readOverviewAloud(question,language),'base64');
      const input=new FormData();input.append('audio',new Blob([bytes],{type:'audio/wav'}),'question.wav');
      input.append('attempt',turnId);if(previousId)input.append('replyId',previousId);
      heard=await api('/overview/live/turn-input',input);
      if(!heard.transcript){
        const log=await db.collection('voice_log').findOne({attempt:turnId,task:'overviewPause',restaurant:id});
        heard.transcript=log?.transcript;
      }
      assert.equal(heard.decision,'ready','Turn decision: '+heard.decision);
      transcript=heard.transcript;language=heard.inputLanguage;
    }
    const body={turnId,question:transcript,inputLanguage:language,previousId,date:today,days:'7'};
    answer=await api('/overview/live/report',body);
    const saved=await db.collection('overview_questions').findOne({_id:answer.id,restaurant:id});
    const after=await snapshot(id);
    const fixtures={};
    if(expected.vendorDue!==undefined)fixtures.vendorBalance=(await api('/vendors')).balances.find(b=>b.vendor==='Sonu').due;
    if(expected.prepTop){
      const prep=await api('/prep/example');
      const dishes=prep.nextService.dishes, max=Math.max(...dishes.map(d=>d.pointEstimate));
      fixtures.topDish=dishes.filter(d=>d.pointEstimate===max).map(d=>d.name);
    }
    const allowed=expected.staff?['whatsapp_staff']:expected.upi?['restaurants']:expected.vendorDue!==undefined?['vendor_events']:expected.stockKg!==undefined?['inventory_items','inventory_entries']:expected.received?['bills']:expected.off?['menu']:[];
    for(const key of domains.filter(k=>!allowed.includes(k)))assert.deepEqual(after[key],before[key],'Unexpected write to '+key);
    if(expected.sheet){
      const sheet=await api('/prep/next?date='+expected.sheet.date);
      const dish=name=>sheet.nextService.dishes.find(d=>d.name===name);
      const offered=sheet.nextService.dishes.filter(d=>!sheet.saved.service.excluded.includes(d.name))
        .sort((a,b)=>b.pointEstimate-a.pointEstimate);
      const net=sheet.savings.estimate?.netPaise;
      const values={
        savings:[Math.round(Math.abs(net)/100)], tickets:[sheet.orderCount], demand:[dish('Dosa').pointEstimate], tea:[dish('Tea').pointEstimate],
        saved:[sheet.saved.portions.Dosa], highest:[offered[0].name], lowest:[offered.at(-1).name],
        total:[Object.values(sheet.saved.portions).reduce((a,b)=>a+b,0)], range:[dish('Tea').low,dish('Tea').high],
        excluded:sheet.saved.service.excluded,
      }[expected.sheet.field];
      assert.equal(saved.answer.forecastDate, expected.sheet.date, 'Spoken answer must use that service date');
      assert.equal(sheet.demo,false);
      assert.equal(sheet.nextService.date,expected.sheet.date);
      const terms=expected.words;
      for(const v of values) {
        if(typeof v==='number') assert.match(answer.text.replaceAll(',',''),new RegExp('(?<![0-9])'+v+'(?![0-9])'),'Expected dashboard value '+v);
        else if(expected.sheet.field==='excluded'){
          assert.equal(v,'Paneer');
          assert.doesNotMatch(answer.text,/not excluded|is included|still included|is on the menu|no indication/i);
        }
        else assert.match(v,new RegExp(terms[0],'iu'));
      }
    }
    check(answer,expected,saved,after,fixtures);
    if(allowed.length || expected.proposal){
      const replay=await api('/overview/live/report',body);
      assert.equal(replay.id,answer.id);assert.deepEqual(await snapshot(id),after,'Duplicate delivery changed shop again');
    }
    if(audio){
      const res=await fetch(origin+'/overview/'+answer.id+'/speech',{method:'POST',headers:{authorization:'Bearer '+c.id,'content-type':'application/json'},body:JSON.stringify({stream:true}),signal:AbortSignal.timeout(30000)});
      assert.ok(res.ok && res.headers.get('content-type')?.startsWith('audio/pcm'),'No playable speech response');
      const pcm=Buffer.from(await res.arrayBuffer());
      assert.ok(pcm.length>1000 && pcm.some(byte=>byte!==0),'Silent or empty response audio');
      // The provider stream ends just before the server persists its audit event.
      const generated={restaurant:id,attempt:answer.id,task:'overviewReply',status:'generated'};
      let completed=false;
      for(let n=0;n<50 && !completed;n++){
        const [log,question]=await Promise.all([
          db.collection('voice_log').findOne(generated),
          db.collection('overview_questions').findOne({_id:answer.id,restaurant:id,'playback.generated':{$exists:true}}),
        ]);
        completed=Boolean(log && question);
        if(!completed)await new Promise(resolve=>setTimeout(resolve,50));
      }
      assert.ok(completed,'Speech generation or its audit event missing');
    }
    previousId=answer.id;
  }
  try{
    if(c.prior)await ask(...c.prior);
    await ask(c.question,c.expected);
    return {ok:true,answer:answer.text,transcript:heard?.transcript};
  }catch(error){return {ok:false,error:error.message.slice(0,450),answer:answer?.text,transcript:heard?.transcript};}
}

const results=[];
try {
  let index=0;
  async function worker(){
    while(index<scenarios.length){
      const c=scenarios[index++];let result;
      try{result=await run(c);}catch(error){result={ok:false,error:'Setup or transport: '+error.message};}
      results.push({id:c.id,group:c.group,question:c.question,...(c.prior && {previousQuestion:c.prior[0]}),...result});
      if(!result.ok)console.error(c.id,result.error,result.answer || '');
      if(results.length%20===0)console.log('Completed',results.length,'of',scenarios.length);
    }
  }
  await Promise.all(Array.from({length:Math.min(5,scenarios.length)},()=>worker()));
  const passed=results.filter(r=>r.ok).length;
  const report={date:today,mode:audio?'synthesized speech':'transcript',passed,total:results.length,
    results:results.sort((a,b)=>a.id.localeCompare(b.id,undefined,{numeric:true}))};
  if(process.env.PANKTI_QA_REPORT)await writeFile(process.env.PANKTI_QA_REPORT,JSON.stringify(report,null,2)+'\n');
  console.log(passed+'/'+results.length,report.mode,'scenarios passed');
  if(passed!==results.length)process.exitCode=1;
}finally{await new Promise(resolve=>server.close(resolve));await close();for(const fn of cleanup)await fn();}
