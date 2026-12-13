import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {overviewActivity} from './services/overview-activity.mjs';

function connection(){
  return Object.assign(new EventEmitter(),{messages:[],set(){},flushHeaders(){},
    write(line){this.messages.push(JSON.parse(line.slice(6)));}});
}
test('display-only progress replays the current lookup, isolates turns and drops finished work',()=>{
  const hub=overviewActivity();
  const report=connection(), one=connection(), other=connection();
  const work=hub.track('shop/owner/turn',report);
  work('forecast');
  hub.subscribe('shop/owner/turn',one);
  hub.subscribe('other/owner/turn',other);
  assert.deepEqual(one.messages,['forecast']);
  work('forecast');
  work('menuAvailability');
  assert.deepEqual(one.messages,['forecast','menuAvailability']);
  assert.deepEqual(other.messages,[]);
  one.emit('close');
  work('vendors');
  assert.equal(one.messages.length,2);
  report.emit('close');
  const next=connection();
  hub.subscribe('shop/owner/turn',next);
  assert.deepEqual(next.messages,[]);
  next.emit('close');other.emit('close');
});
