import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { testDatabase } from './test-database.mjs';
import { openStore } from './store.mjs';
import { metricRecipe, recipeRevision } from './services/metric-recipe.mjs';
import { batchDraft } from './services/house-batch.mjs';

test('draft recovers real publisher formats and preserves a previously measured kitchen ingredient', () => {
  const rows = [
    ['paste', '1 teaspoon ginger garlic paste (or 1 inch ginger + 3 garlic cloves)'],
    [
      'flour',
      '2 cups (250 grams) all-purpose flour ((or 1 cup wheat flour + 1 cup all-purpose flour))',
    ],
    ['cream', '1 or 2 tablespoons light cream (or low fat cream)'],
    ['capsicum', 'cup of finely chopped capsicum: 1/2'],
    ['cloves', '2 cloves'],
    ['filling', 'For the filling'],
    ['salt', 'salt as required'],
  ];
  const recipe = metricRecipe({
    metricVersion: 1,
    portions: 3,
    ingredients: [
      ...rows.map(([name, sourceMeasure]) => ({ name, sourceMeasure, unit: null, quantity: null })),
      {
        name: 'mushrooms',
        quantity: 200,
        maxQuantity: 250,
        unit: 'g',
        sourceMeasure: '200 to 250 grams button mushrooms',
      },
      { name: 'oil', kitchen: true, unit: 'g', quantity: 19, sourceMeasure: '1 tablespoon oil' },
    ],
  });
  // The publisher’s volume is preserved for research; inventory waits for the ingredient form.
  assert.deepEqual(
    recipe.ingredients.filter((i) => i.unit === 'ml').map((i) => i.quantity),
    [5, 15, 120],
  );
  const draft = batchDraft(recipe);
  assert.deepEqual(
    draft.lines.map((i) => [i.name, i.quantity, i.unit]),
    [
      ['paste', null, null],
      ['flour', 250, 'g'],
      ['cream', null, null],
      ['capsicum', null, null],
      ['cloves', null, null],
      ['salt', null, null],
      ['mushrooms', 225, 'g'],
      ['oil', 19, 'g'],
    ],
  );
});

test('confirmed batches, historical deltas, concurrent replays and physical counts', async (t) => {
  const { name, db } = await testDatabase(t),
    store = await openStore(name);
  t.after(() => store.close());
  const shop = 'kitchen';
  const id = (
    await store.importMenu(shop, [
      { name: 'Mushroom Kadai', price: 12500, variant: '', category: 'Mains' },
    ])
  ).menu[0].id;
  const move = async (mode, quantity) =>
    store.postInventory(shop, {
      mode,
      version: (await store.inventory(shop)).version,
      source: 'manual',
      request: randomUUID(),
      lines: [{ name: 'Button mushrooms', quantity, unit: 'kg' }],
    });
  await move('count', 2);
  const order = async () => store.createBill(shop, randomUUID(), [{ item: id, quantity: 2 }]);
  const bill = await order();
  const quantity = async () => (await store.inventory(shop)).items[0].quantity;
  assert.equal(await quantity(), 2);
  assert.equal((await store.pendingOrders(shop)).length, 1);
  const make = async (grams) => {
    const recipe = (await store.recipeFor(shop, id)).recipe;
    return store.confirmBatch(shop, id, {
      revision: recipe ? recipeRevision(recipe) : null,
      batch: {
        portions: 4,
        lines: [
          { name: 'Button mushrooms', mode: 'track', quantity: grams, unit: 'g', stockItem: null },
          { name: 'Cream', mode: 'omit', quantity: null, unit: null, stockItem: null },
        ],
      },
    });
  };
  await make(300);
  const review = async (n = bill.number) => store.reviewOrder(shop, n);
  const apply = async (r) => store.reviewOrder(shop, r.number, r.revision);
  const r = await review();
  assert.equal(r.changes[0].delta, -0.15);
  await Promise.all([apply(r), apply(r), apply(r)]);
  assert.equal(await quantity(), 1.85);
  assert.equal((await store.pendingOrders(shop)).length, 0);
  assert.equal(
    await db.collection('inventory_entries').countDocuments({ source: 'recipe-correction' }),
    1,
  );
  await make(320);
  const stale = await review();
  await make(280);
  await assert.rejects(apply(stale), /changed/);
  const less = await review();
  assert.equal(less.changes[0].delta, 0.01);
  await apply(less);
  assert.equal(await quantity(), 1.86);
  const next = await order();
  assert.equal(await quantity(), 1.72);
  await move('count', 1.62);
  const count = (await store.inventory(shop)).activity[0].changes[0];
  assert.deepEqual([count.before, count.after, count.delta], [1.72, 1.62, -0.1]);
  await make(350);
  const covered = await review(next.number);
  assert.equal(covered.changes.length, 0);
  assert.match(covered.notes[0], /later shelf count/);
  await apply(covered);
  await apply(covered);
  assert.equal(await quantity(), 1.62);
  await assert.rejects(store.reviewOrder('another-shop', bill.number), /not found/);
});

test('a correction never returns mushrooms that were never on the shelf', async (t) => {
  const { name } = await testDatabase(t),
    store = await openStore(name);
  t.after(() => store.close());
  const shop = 'shortage',
    id = (
      await store.importMenu(shop, [
        { name: 'Mushroom Kadai', category: 'Mains', price: 10000, variant: '' },
      ])
    ).menu[0].id;
  const confirm = async (quantity) => {
    const r = (await store.recipeFor(shop, id)).recipe;
    return store.confirmBatch(shop, id, {
      revision: r ? recipeRevision(r) : null,
      batch: {
        portions: 1,
        lines: [{ name: 'Mushrooms', mode: 'track', quantity, unit: 'g', stockItem: null }],
      },
    });
  };
  await store.postInventory(shop, {
    request: randomUUID(),
    mode: 'receive',
    source: 'manual',
    lines: [{ name: 'Mushrooms', quantity: 300, unit: 'g' }],
  });
  await confirm(1000);
  const bill = await store.createBill(shop, randomUUID(), [{ item: id, quantity: 1 }]);
  assert.equal((await store.inventory(shop)).items[0].quantity, 0);
  for (const [requested, expected] of [
    [800, 0],
    [200, 0.1],
  ]) {
    await confirm(requested);
    const review = await store.reviewOrder(shop, bill.number);
    await store.reviewOrder(shop, bill.number, review.revision);
    assert.equal((await store.inventory(shop)).items[0].quantity, expected);
  }
});
