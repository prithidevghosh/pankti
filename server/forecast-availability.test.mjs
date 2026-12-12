import test from 'node:test';
import assert from 'node:assert/strict';
import { testDatabase } from './test-database.mjs';
import { availabilityDays } from '../forecast/availability.mjs';

test('availability follows service cutoffs, midnight expiry and the issue time', async t => {
  const { db } = await testDatabase(t);
  const logs = db.collection('dish_availability');
  const day = '2025-01-02';
  const changes = (item, entries, restaurant = 'a') => ({
    _id: { restaurant, day, item }, changes: entries.map(([time,status]) =>
      ({at:new Date(day + 'T' + time + ':00+05:30').toISOString(),status})),
  });
  await logs.insertMany([
    changes('dal', [['03:30','sold-out'],['05:00','offered']]),
    changes('roti', [['03:00','off-menu'],['04:00','offered']]),
    changes('tea', [['11:00','offered'],['14:00','sold-out']]),
    changes('foreign', [['06:00','sold-out']], 'b'),
  ]);
  const read = cutoff => availabilityDays(db,'a','2025-01-01',cutoff,4);
  const rows = await read('2025-01-02T07:00:00Z'); // 12:30 IST
  const statuses = Object.fromEntries(rows.map(r => [r.date + '/' + r.item,r.status]));
  assert.deepEqual(statuses, {
    '2025-01-01/dal':'constrained','2025-01-02/dal':'constrained',
    '2025-01-01/roti':'constrained','2025-01-02/roti':'offered','2025-01-02/tea':'offered',
  });
  const later = await read('2025-01-04T06:00:00Z');
  assert.ok(later.some(r=>r.item === 'tea' && r.status === 'constrained'));
  assert.ok(later.every(r=>r.date <= day));
});
