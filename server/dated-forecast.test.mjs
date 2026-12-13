import test from 'node:test';
import assert from 'node:assert/strict';
import { spokenForecastView, forecastMeasureView, speakPrepSavings } from './services/dated-forecast.mjs';
import { createApp } from './app.mjs';
import { testDatabase } from './test-database.mjs';
import { seedVoiceForecast, serviceDate } from '../evals/forecast-voice-fixture.mjs';

test('voice reads the same dated, restaurant-scoped publication and saved decisions as the prep date picker', async t => {
  const {name,db}=await testDatabase(t);
  const today='2026-12-13';
  const {app,close}=await createApp({database:name,verify:async token=>token,
    forecastOptions:{now:()=>Date.parse(today+'T23:59+05:30')}});
  const server=app.listen(0,'127.0.0.1');
  await new Promise(resolve=>server.once('listening',resolve));
  t.after(async()=>{await new Promise(resolve=>server.close(resolve));await close();});
  const request=(owner,path,body)=>fetch('http://127.0.0.1:'+server.address().port+'/api'+path,{
    method:body?'POST':'GET',headers:{authorization:'Bearer '+owner,'Content-Type':'application/json'},
    body:body && JSON.stringify(body)});
  for(const owner of ['cafe','other'])
    await request(owner,'/workspace',{name:owner,city:'Mumbai'});
  const {restaurant:{id}}=await (await request('cafe','/workspace')).json();
  const menu=['Dosa','Tea','Paneer'].map(name=>({name,id:name}));
  await seedVoiceForecast(db,id,menu,today);
  for(let n=1;n<=7;n++){
    const date=serviceDate(today,n), query='?date='+date;
    const voice=await (await request('cafe','/prep/forecast'+query)).json();
    const screen=await (await request('cafe','/prep/next'+query)).json();
    assert.equal(voice.date,screen.nextService.date);
    assert.equal(voice.version,screen.version);
    assert.equal(voice.demo,false);
    assert.equal(voice.simulatedSales,true);
    assert.equal(voice.orderCount,30+n);
    assert.deepEqual(voice.mostExpected,['Dosa']);
    assert.deepEqual(voice.leastExpected,['Tea']);
    for(const d of screen.nextService.dishes){
      const spoken=voice.dishes.find(row=>row.name===d.name);
      assert.equal(spoken.expectedPortions,d.pointEstimate);
      assert.equal(spoken.recommendedPortions,d.plans[screen.saved.policy]);
      assert.equal(spoken.plannedPortions,screen.saved.portions[d.name]);
    }
    assert.equal(voice.totalPlannedPortions,Object.values(screen.saved.portions).reduce((a,b)=>a+b,0));
  }
  assert.equal((await (await request('cafe','/prep/forecast')).json()).date,serviceDate(today,1));
  assert.equal((await request('other','/prep/forecast')).status,409);
  assert.equal((await request('cafe','/prep/forecast?date='+serviceDate(today,8))).status,422);
  assert.equal((await request('cafe','/prep/forecast?date='+today)).status,422);
  const foreign=await db.collection('prep_forecasts').findOne({});
  await db.collection('prep_forecasts').insertOne({...foreign,_id:{restaurant:id,date:serviceDate(today,2)},channel:'delivery',version:'WRONG'});
  assert.equal((await (await request('cafe','/prep/forecast?date='+serviceDate(today,2))).json()).version,foreign.version);
  const firstPlan = {_id:{restaurant:id,version:foreign.version,date:serviceDate(today,1),mode:'next'}};
  await db.collection('prep_plans').updateOne(firstPlan,{$set:{'kitchen.service.excluded':['Paneer','Dosa','Tea']}});
  const closed = await (await request('cafe','/prep/forecast')).json();
  assert.equal(closed.totalPlannedPortions,0);
  assert.deepEqual(closed.mostExpected,[]);
  assert.deepEqual(closed.leastExpected,[]);
  await db.collection('prep_plans').deleteOne(firstPlan);
  await db.collection('prep_forecasts').updateOne({_id:foreign._id},{$set:{
    'nextService.forecasts.$[].q50':10,'nextService.orderForecasts':{}}});
  const tied = await (await request('cafe','/prep/forecast')).json();
  assert.equal(tied.orderCount,null);
  assert.deepEqual(tied.mostExpected,['Dosa','Paneer','Tea']);
  assert.deepEqual(tied.leastExpected,tied.mostExpected);
  assert.ok(tied.dishes.every(d=>d.plannedPortions===d.recommendedPortions && d.savedPortions===null));
  await db.collection('prep_forecasts').deleteMany({});
  assert.equal((await request('cafe','/prep/forecast')).status,409);
});

test('dated net savings are expressed in whole rupees, including losses, zero and unavailable estimates', () => {
  for (const [estimate,amount,reason] of [
    [{netPaise:371223.96,days:8},'₹3,712',null],
    [{netPaise:-15550,days:4},'-₹156',null],
    [{netPaise:0,days:4},'₹0',null],
    [{netPaise:null,days:4},null,'Missing menu prices'],
    [null,null,'Insufficient comparable sales'],
  ]) {
    const sheet={nextService:{date:'2026-12-15',dishes:[]},savings:{estimate,benchmark:{netPaise:999999}}};
    const view=forecastMeasureView(spokenForecastView(sheet),'savings');
    assert.equal(view.date,'2026-12-15');
    assert.equal(view.estimatedNetMoneySaved,amount);
    if(reason) assert.ok(view.unavailableReason.startsWith(reason));
    else assert.equal(view.unavailableReason,null);
  }
});

test('simple spoken savings distinguish gains, losses, no savings and missing data', () => {
  for(const [netPaise,english,hindi] of [
    [371223.96,/save about ₹3,712/,/3,712 रुपये बच/],
    [-15550,/loss of about ₹156/,/156 रुपये का नुकसान/],
    [0,/no net savings/,/कोई फ़र्क/],
    [null,/missing prices/,/दाम नहीं/],
  ]){
    const record=spokenForecastView({nextService:{date:'2026-12-15',dishes:[]},savings:{estimate:{netPaise,days:8}}});
    assert.match(speakPrepSavings(record,'en-IN'),english);
    assert.match(speakPrepSavings(record,'hi-IN'),hindi);
    assert.equal(speakPrepSavings(record,'ta-IN'),null);
  }
});
