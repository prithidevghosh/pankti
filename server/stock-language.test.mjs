import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { openStore } from './store.mjs';
import { testDatabase } from './test-database.mjs';

test('legacy translated labels merge by ingredient and unit, retaining the original diary and subsequent count', async (t) => {
  const { name } = await testDatabase(t);
  const store = await openStore(name);
  t.after(() => store.close());
  const row = (label, unit, quantity) => ({ name: label, quantity, unit });
  const receive = (lines) =>
    store.postInventory('kitchen', {
      source: 'voice',
      mode: 'receive',
      version: 0,
      request: randomUUID(),
      lines,
    });
  await receive([row('फूलगोभी', 'किलो', 2)]);
  await receive([row('फूलगोभी', 'ग्राम', 100)]);
  const understand = async (_, __, { labels }) => ({
    labels: labels.map(({ index, unit }) => ({
      index,
      name: 'Cauliflower',
      unit: unit === 'किलो' ? 'kg' : 'g',
      category: 'produce',
    })),
  });
  await store.ensureEnglishInventory('kitchen', understand);
  await store.ensureEnglishInventory('kitchen', () => assert.fail('Already normalized'));
  const snap = await store.inventory('kitchen');
  assert.equal(snap.items.length, 1);
  assert.equal(snap.items[0].quantity, 2.1);
  assert.equal(snap.activity[0].changes[0].before, 2);
  assert.equal(snap.activity[0].originalChanges[0].unit, 'ग्राम');
  await store.postInventory('kitchen', {
    mode: 'count',
    source: 'voice',
    version: snap.version,
    request: randomUUID(),
    lines: [row('Cauliflower', 'g', 100)],
  });
  assert.equal((await store.inventory('kitchen')).items[0].quantity, 0.1);
});

test('a previously unseen ingredient gets one cached portrait across concurrent loads and remains shop-scoped', async (t) => {
  const { name } = await testDatabase(t);
  const store = await openStore(name);
  t.after(() => store.close());
  const qty = { name: 'Dragon fruit', quantity: 3, unit: 'pcs', category: 'produce' };
  await store.postInventory('a', {
    mode: 'receive',
    source: 'manual',
    version: 0,
    request: randomUUID(),
    lines: [qty],
  });
  const item = (await store.inventory('a')).items[0];
  let draws = 0;
  const draw = async (n, c) => {
    assert.equal(n, qty.name);
    assert.equal(c, qty.category);
    draws++;
    return Buffer.from('image bytes');
  };
  await assert.rejects(store.stockPrint('b', item._id, draw), { status: 404 });
  await Promise.all(Array.from({ length: 5 }, () => store.stockPrint('a', item._id, draw)));
  assert.ok((await store.stockPrint('a', item._id, draw)).image);
  assert.equal(draws, 1);
});
