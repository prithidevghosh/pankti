import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { registerPrep } from './routes/prep.mjs';

test('live refresh streams actual worker events while running and shares concurrent requests', async t => {
  const app = express();
  let started = 0, finish;
  const gate = new Promise(resolve => { finish = resolve; });
  const dish = {itemId:'rice',name:'Rice',method:'Chronos-2',pointEstimate:2};
  const store = {
    async refreshForecast(id, asOf, {firstService,onProgress}) {
      started++;
      assert.equal(firstService,'2026-12-14');
      onProgress('Reading menu and dine-in bills',{stage:'sales',firstService});
      await gate;
      onProgress('Chronos-2 returned predictions for 1 dishes');
    },
    nextForecast:async()=>({version:'v',nextService:{engine:'Chronos-2',date:'2026-12-14',asOf:'2026-12-12',dishes:[dish],forecasts:[{item_id:'rice',target_date:'2026-12-14',method_used:'Chronos-2',q10:1,q50:2,q90:3,recommended_portions:3}]}}),
    menuFor:async()=>[], prepPlan:async()=>null,
  };
  registerPrep(app,{store,requireRestaurant:()=>({id:'one'}),forecastOptions:{now:()=>Date.parse('2026-12-13T11:00:00+05:30')}});
  const server = app.listen(0,'127.0.0.1');
  await new Promise(resolve=>server.once('listening',resolve));
  t.after(()=>{finish();server.closeAllConnections();return new Promise(resolve=>server.close(resolve));});
  const refresh = ()=>fetch('http://127.0.0.1:'+server.address().port+'/api/prep/refresh?upcoming=1',
    {method:'POST',headers:{Accept:'application/x-ndjson'}});
  const first = await refresh();
  const reader = first.body.pipeThrough(new TextDecoderStream()).getReader();
  assert.equal(JSON.parse((await reader.read()).value).message,'Reading menu and dine-in bills');
  const second = await refresh();
  finish();
  const rows = (await second.text()).trim().split('\n').map(JSON.parse);
  assert.deepEqual(rows.map(e=>e.type),['progress','progress','result']);
  assert.equal(rows[0].firstService,'2026-12-14');
  assert.equal(rows[0].stage,'sales');
  assert.equal(started,1);
  assert.equal(rows.at(-1).record.nextService.engine,'Chronos-2');
  store.refreshForecast = async()=>{throw Object.assign(Error('Model unavailable'),{status:503});};
  const failed = (await (await refresh()).text()).trim().split('\n').map(JSON.parse);
  assert.deepEqual(failed,[{type:'error',message:'Model unavailable'}]);
});
