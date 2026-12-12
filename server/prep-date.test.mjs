import test from 'node:test';
import assert from 'node:assert/strict';
import { sheetForDate } from './services/prep-date.mjs';

test('select the dated model row by dish ID; reject missing rows, legacy sheets and dates outside the run', () => {
  const dish = { itemId:'a', name:'Rice', pointEstimate:90, plans:{balanced:95},
    history:[{date:'2026-12-07',portions:0},{date:'2026-11-30',portions:8},{date:'2026-11-23',portions:null},{date:'2026-12-08',portions:50}] };
  const sheet = {engine:'Chronos-2',date:'2026-12-12',asOf:'2026-12-11',dishes:[dish], forecasts:[{method_used:'Chronos-2',target_date:'2026-12-13',item_id:'a',q10:1,q50:3,q90:6,typical_portions:0,recommended_portions:4}]};
  assert.throws(()=>sheetForDate(sheet),{status:422});
  const valid = {...sheet.forecasts[0],target_date:sheet.date,q50:2.375};
  assert.equal(sheetForDate({...sheet,forecasts:[valid]}).dishes[0].pointEstimate,2.375);
  assert.throws(()=>sheetForDate({...sheet,forecasts:[{...valid,recommended_portions:null}]}),{status:409});
  const day = sheetForDate(sheet,'2026-12-13').dishes[0];
  assert.equal(day.pointEstimate,3);
  assert.deepEqual(day.plans,{lean:3,balanced:4,buffered:6});
  assert.throws(()=>sheetForDate(sheet,'2026-12-19'),{status:422});
  assert.throws(()=>sheetForDate(sheet,'2026-12-14'),{status:422});
  assert.throws(()=>sheetForDate({...sheet,engine:undefined}),{status:409});
  assert.throws(()=>sheetForDate(sheet,'2026-12-10'));
});
