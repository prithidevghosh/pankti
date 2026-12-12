import test from 'node:test';
import { randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
import { testDatabase } from './test-database.mjs';
import { datedForecast } from './services/dated-forecast.mjs';

test('dated predictions distinguish order tickets, historical portions and published dish forecasts', async t => {
  const {db} = await testDatabase(t);
  const shop = {id:'kitchen', forecastCutoffHour:4};
  let number = 0;
  const ordered = (created, restaurant='kitchen', serviceChannel='dine-in') => ({_id:randomUUID(),request:randomUUID(),number:++number,total:200,paid:null,method:null,restaurant, created:new Date(created).toISOString(),serviceChannel,
    lines:[{name:'Rice bowl',item:'rice',variant:'',price:100,quantity:2}]});
  // The 03:59 bill still belongs to Monday service. The 04:00 bill belongs to Tuesday.
  await db.collection('bills').insertMany([
    ordered('2026-11-30T10:00+05:30'), ordered('2026-12-07T19:00+05:30'), ordered('2026-12-08T03:59+05:30'),
    ordered('2026-12-08T04:00+05:30'), ordered('2026-12-07T12:00+05:30','other'),
    ordered('2026-12-07T12:00+05:30','kitchen','delivery'), ordered('2026-12-14T12:00+05:30'),
  ]);
  const date = '2026-12-14', now = Date.parse('2026-12-13T11:00+05:30');
  const estimate = () => datedForecast(db,shop,date,now);
  const base = await estimate();
  assert.deepEqual(base.comparableDays.map(d=>d.orders),[1,2]);
  assert.equal(base.orderCount,2);
  assert.equal(base.dishes[0].expectedPortions,3);
  assert.equal((await datedForecast(db,{id:'empty'},date,now)).orderCount,null);
  await db.collection('prep_forecasts').insertOne({
    _id:{restaurant:'kitchen',date:'2026-12-13'}, version:'test',nextService:{date:'2026-12-13',asOf:'2026-12-12',dishes:[{itemId:'rice',name:'Rice bowl'}],
      forecasts:[{item_id:'rice',target_date:date+'T00:00:00.000',expected_portions:9,q50:8,q90:14,typical_portions:8,recommended_portions:12,typical_method:'dish history median'}]}});
  const published = await estimate();
  assert.equal(published.orderCount,2);
  assert.equal(published.dishes[0].expectedPortions,9);
  assert.equal(published.dishes[0].recommendedPortions,12);
  assert.equal(published.dishes[0].method,'dish history median');
});
