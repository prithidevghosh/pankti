import test from 'node:test';
import assert from 'node:assert/strict';
import { sheetForDate } from './services/prep-date.mjs';

test('select the dated model row by dish ID; extrapolate only from observed weekdays', () => {
  const dish = { itemId:'a', name:'Rice', pointEstimate:90, plans:{balanced:95},
    history:[{date:'2026-12-07',portions:0},{date:'2026-11-30',portions:8},{date:'2026-11-23',portions:null},{date:'2026-12-08',portions:50}] };
  const sheet = {date:'2026-12-12',asOf:'2026-12-11',dishes:[dish], forecasts:[{target_date:'2026-12-13',item_id:'a',q10:1,q50:3,q90:6,typical_portions:0,recommended_portions:4}]};
  assert.equal(sheetForDate(sheet).dishes[0].pointEstimate,90);
  const day = sheetForDate(sheet,'2026-12-13').dishes[0];
  assert.equal(day.pointEstimate,0);
  assert.deepEqual(day.plans,{lean:3,balanced:4,buffered:6});
  const later=sheetForDate(sheet,'2027-03-01');
  assert.equal(later.basis,'weekday-outlook');
  assert.equal(later.dishes[0].pointEstimate,4);
  assert.equal(later.dishes[0].high,null);
  assert.throws(()=>sheetForDate(sheet,'2026-12-10'));
});
