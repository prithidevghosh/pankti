import assert from 'node:assert/strict';
import test from 'node:test';
import {spokenStockMeasure,currentStockAnswer} from './services/overview-stock-answer.mjs';
import {stockMeasure} from '../apps/web/src/stock-measure.js';

test('the voice and shelf agree on units while preserving the shelf precision',()=>{
  const powder={name:'Baking powder',quantity:.035346,unit:'kg'};
  assert.equal(stockMeasure(powder.quantity,powder.unit),'35.346 g');
  assert.equal(spokenStockMeasure(powder,'en-IN'),'about 35.3 grams');
  assert.equal(spokenStockMeasure(powder,'hi-IN'),'लगभग 35.3 ग्राम');
  assert.equal(powder.quantity,.035346);
  assert.match(spokenStockMeasure({quantity:.087654,unit:'L'},'en-IN'),/^about 87.7 millilit/);
  assert.equal(spokenStockMeasure({quantity:.5,unit:'kg'},'en-IN'),'500 grams');
  assert.equal(spokenStockMeasure({quantity:1.25,unit:'kg'},'en-IN'),'1.25 kilograms');
  assert.match(spokenStockMeasure({quantity:.000001,unit:'kg'},'en-IN'),/0.001 grams?/);
  assert.equal(spokenStockMeasure({quantity:0,unit:'kg'},'en-IN'),'0 kilograms');
  assert.equal(spokenStockMeasure({quantity:2,unit:'box'},'en-IN'),null);
});

test('named and whole-kitchen answers use the same measure and keep distinct ingredients separate',async()=>{
  const store={inventory:async()=>({items:[{name:'Baking powder',quantity:.035346,unit:'kg'}]})};
  const ask=stock=>currentStockAnswer(store,'test',stock,'en-IN');
  assert.equal((await ask('baking powder')).text,'You have about 35.3 grams of Baking powder left.');
  assert.match((await ask('*')).text,/about 35.3 grams/);
  assert.equal(await ask('Baking soda'),null);
});
