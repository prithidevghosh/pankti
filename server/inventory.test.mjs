import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { openStore } from './store.mjs';
import { testDatabase } from './test-database.mjs';

test('inventory serializes concurrent receipts, preserves units and rolls back invalid or stale changes', async (t) => {
  const { name } = await testDatabase(t);
  const store = await openStore(name);
  t.after(() => store.close());
  const add = (rows, opts = {}) => ({
    source: 'manual',
    mode: 'receive',
    version: 0,
    request: randomUUID(),
    lines: rows,
    ...opts,
  });
  const rice = (quantity, unit = 'kg') => ({ name: 'Rice', quantity, unit });
  const receipt = add([{ ...rice(500, 'g'), threshold: 300 }]);
  const results = await Promise.all([
    store.postInventory('a', receipt),
    store.postInventory('a', receipt),
  ]);
  assert.deepEqual(results.map((r) => r.duplicate).sort(), [false, true]);
  await Promise.all([
    store.postInventory('a', add([rice(1)])),
    store.postInventory('a', add([rice(1, 'bag')])),
  ]);
  const snapshot = await store.inventory('a');
  assert.equal(snapshot.items.find((i) => i.unit === 'kg').quantity, 1.5);
  assert.equal(snapshot.items.find((i) => i.unit === 'kg').threshold, 0.3);
  assert.equal(snapshot.items.find((i) => i.unit === 'bag').quantity, 1);
  assert.equal(snapshot.activity.length, 3);
  assert.deepEqual((await store.inventory('b')).items, []);
  await assert.rejects(store.postInventory('a', add([rice(0.1), rice(100)], { mode: 'use' })), {
    status: 422,
  });
  await assert.rejects(store.postInventory('a', add([rice(0)], { mode: 'count' })), {
    status: 409,
  });
  await store.postInventory('a', add([rice(0)], { mode: 'count', version: snapshot.version }));
  assert.equal((await store.inventory('a')).items.find((i) => i.unit === 'kg').quantity, 0);
  const data = add([rice(4)], { source: 'bill', billId: 'a'.repeat(64), billRevision: 0 });
  const bill = {
    vendor: 'Shop',
    number: '01',
    lines: [{ name: 'Rice', unit: 'kg', quantity: 4, ratePaise: 100 }],
  };
  const file = { mimetype: 'image/png', buffer: Buffer.from('source') };
  await store.addInvoice('a', data.billId, bill, file);
  await assert.rejects(store.postInventory('b', data), { status: 404 });
  await assert.rejects(store.postInventory('a', { ...data, billRevision: 1 }), { status: 409 });
  await store.postInventory('a', data);
  const copy = { ...data, billId: 'b'.repeat(64), request: randomUUID() };
  await store.addInvoice('a', copy.billId, bill, file);
  assert.equal((await store.postInventory('a', copy)).duplicate, true);
  const final = await store.inventory('a');
  assert.equal(final.items.find((i) => i.unit === 'kg').quantity, 4);
  assert.deepEqual(final.pending, []);
});

test('weekly usage assigns changes to Indian dates and keeps zero days and ledger units', async t => {
  const { name, db } = await testDatabase(t);
  const store = await openStore(name);
  t.after(() => store.close());
  let version = 0;
  const movement = (restaurant, created, source, delta) => ({
    _id:randomUUID(), restaurant, created, version:++version, source, mode:'use',
    changes:[{itemId:'rice',name:'Rice',unit:'kg',delta}]
  });
  await db.collection('inventory_entries').insertMany([
    movement('a','2026-12-06T18:29:59.999Z','manual',-8),
    movement('a','2026-12-06T18:30:00.000Z','order',-.5),
    movement('a','2026-12-12T18:29:59.999Z','voice',-.2),
    movement('a','2026-12-12T18:30:00.000Z','order',-.3),
    movement('a','2026-12-13T18:30:00.000Z','order',-5),
    movement('b','2026-12-12T19:00:00.000Z','manual',-3)
  ]);
  const end = '2026-12-13';
  const range = await store.dailyUsage('a',end,7);
  assert.equal(range.trend.length,7);
  assert.equal(range.trend[0].date,'2026-12-07');
  assert.deepEqual(range.trend.map(d=>d.ingredients[0]?.sales ?? 0),[.5,0,0,0,0,0,.3]);
  assert.deepEqual(range.trend.map(d=>d.ingredients[0]?.kitchen ?? 0),[0,0,0,0,0,.2,0]);
  assert.deepEqual(range.trend.at(-1), await store.dailyUsage('a',end));
});
