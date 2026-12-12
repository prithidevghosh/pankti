import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { testDatabase } from './test-database.mjs';
import { openStore } from './store.mjs';
import { batchDraft } from './services/house-batch.mjs';
import { recipeRevision } from './services/metric-recipe.mjs';

test('a bill consumes stock once across retries, concurrent sales, later payments and kitchen edits', async (t) => {
  const { db, name } = await testDatabase(t);
  const store = await openStore(name);
  t.after(() => store.close());
  const shop = 'test-kitchen',
    other = 'another-shop';
  const dish = (name) => ({ name, category: 'Mains', variant: '', price: 12000 });
  const { menu } = await store.importMenu(shop, [dish('Khichdi'), dish('Pulao')]);
  const [a, b] = menu.map((i) => i.id);
  const posted = async (restaurant) =>
    store.postInventory(restaurant, {
      request: randomUUID(),
      mode: 'receive',
      source: 'manual',
      lines: [
        { name: 'Rice', unit: 'kg', quantity: 1 },
        { name: 'Sunflower oil', unit: 'ml', quantity: 100 },
      ],
    });
  await posted(shop);
  await posted(other);
  const oil = (await store.inventory(shop)).items.find((i) => i.name === 'Sunflower oil');
  const mapping = {
    portions: 2,
    portion: 'bowl',
    ingredients: [
      { name: 'Rice', quantity: 100, unit: 'g' },
      { name: 'Oil', quantity: 1, unit: 'tablespoon' },
      { name: 'Onion', quantity: 1, unit: 'pcs' },
      { name: 'Cumin', quantity: 2, unit: 'g' },
    ],
  };
  await db.collection('menu').updateOne({ _id: a }, { $set: { recipe: mapping } });
  const row = await store.recipeFor(shop, a);
  const revision = recipeRevision(row.recipe);
  const edit = { revision, quantity: 20, unit: 'ml', stockItem: oil._id };
  await assert.rejects(
    store.setKitchenMeasure(shop, a, 1, { ...edit, unit: 'g' }),
    /same weight or volume/,
  );
  await assert.rejects(
    store.setKitchenMeasure(shop, a, 1, {
      ...edit,
      stockItem: (await store.inventory(other)).items[0]._id,
    }),
    /same weight or volume/,
  );
  await store.setKitchenMeasure(shop, a, 1, edit);
  await assert.rejects(store.setKitchenMeasure(shop, a, 1, edit), /recipe changed/);
  const edited=(await store.recipeFor(shop,a)).recipe;
  await store.confirmBatch(shop,a,{revision:recipeRevision(edited),batch:batchDraft(edited)});
  const req = randomUUID(),
    basket = [
      { item: a, quantity: 2 },
      { item: b, quantity: 1 },
    ];
  const issue = () => store.createBill(shop, req, basket);
  await assert.rejects(store.createBill(shop, randomUUID(), basket, { [a]: 1 }), /price changed/);
  // Force the journal insert to fail after the item updates, then retry normally.
  await db.command({ collMod: 'inventory_entries', validator: { source: { $ne: 'order' } } });
  await assert.rejects(issue(), (e) => e.code === 121);
  assert.equal(await db.collection('bills').countDocuments({ restaurant: shop }), 0);
  assert.deepEqual(
    (await store.inventory(shop)).items.map((i) => i.quantity),
    [1, 0.1],
  );
  await db.command({ collMod: 'inventory_entries', validator: {} });
  const same = await Promise.all(Array.from({ length: 8 }, issue));
  assert.equal(new Set(same.map((i) => i.id)).size, 1);
  await store.markPaid(shop, same[0].id, 'cash');
  await issue();
  let snap = await store.inventory(shop);
  assert.deepEqual(
    snap.items.map((i) => i.quantity),
    [0.9, 0.08],
  );
  assert.equal(snap.activity.filter((e) => e.source === 'order').length, 1);
  assert.equal(snap.activity[0].issues.length, 3);
  const second = () => store.createBill(shop, randomUUID(), [{ item: a, quantity: 12 }]);
  await Promise.all([second(), second()]);
  snap = await store.inventory(shop);
  assert.equal(snap.activity.filter((e) => e.source === 'order').length, 3);
  assert.deepEqual(
    snap.items.map((i) => i.quantity),
    [0, 0],
  );
  assert.ok(snap.activity[0].issues.some((i) => i.includes('Rice · short by 0.3 kg')));
  assert.deepEqual(
    (await store.inventory(other)).items.map((i) => i.quantity),
    [1, 0.1],
  );
});
