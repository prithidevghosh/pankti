import { priorHouseholdWeights } from './services/household-measure.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { openStore } from './store.mjs';
import { testDatabase } from './test-database.mjs';
import { metricRecipe, recipeRevision } from './services/metric-recipe.mjs';
import { batchDraft } from './services/house-batch.mjs';
import {
  researchMeasures,
  measureTargets,
  fillRecipeMeasures,
  measureKey,
} from './services/measure-backfill.mjs';

test('refresh fills an existing recipe once; the active draft or confirmed kitchen batch drives new orders', async (t) => {
  const { db, name } = await testDatabase(t),
    shop = 'kitchen',
    store = await openStore(name);
  t.after(() => store.close());
  const {
    menu: [dish],
  } = await store.importMenu(shop, [
    { name: 'Mushroom Kadai', price: 10000, variant: '', category: 'Mains' },
  ]);
  const recipe = metricRecipe({
    portions: 3,
    ingredients: [
      { name: 'Mushrooms', quantity: 200, maxQuantity: 250, unit: 'g' },
      { name: 'Onions', sourceMeasure: '½ cup onions, chopped', quantity: 0.5, unit: 'cup' },
      { name: 'Cloves', sourceMeasure: '2 cloves', quantity: null, unit: null },
    ],
  });
  await db
    .collection('menu')
    .updateOne({ _id: dish.id }, { $set: { recipe, recipeWork: { status: 'ready' } } });
  await store.postInventory(shop, {
    source: 'manual',
    mode: 'count',
    version: 0,
    request: randomUUID(),
    lines: ['Mushrooms', 'Onion', 'Cloves'].map((name) => ({ name, unit: 'kg', quantity: 1 })),
  });
  await Promise.all([store.checkRecipes(shop), store.checkRecipes(shop)]);
  let entered,
    release,
    calls = 0;
  const active = new Promise((r) => (entered = r)),
    gate = new Promise((r) => (release = r));
  const run = store.runRecipe({
    restaurant: shop,
    enrich: async ({ targets }) => {
      calls++;
      assert.deepEqual(
        targets.map((t) => [t.name, t.preferred]),
        [['Cloves', 'g']],
      );
      entered();
      await gate;
      return targets.map((t) => ({
        index: t.index,
        quantity: t.name === 'Onions' ? 80 : 0.4,
        unit: 'g',
        basis: 'Example conversion',
        source: null,
        kind: 'planning',
        stockItem: t.stockItem,
      }));
    },
  });
  await Promise.race([active, run.then(() => assert.fail('Worker exited before searching'))]);
  assert.equal(await store.checkRecipes(shop), null);
  assert.equal(await store.runRecipe({ restaurant: shop }), false);
  release();
  await run;
  assert.equal(calls, 1);
  assert.equal(await store.checkRecipes(shop), null);
  const r = (await store.recipeFor(shop, dish.id)).recipe,
    draft = batchDraft(r);
  assert.deepEqual(
    draft.lines.map((i) => i.quantity),
    [225, 80, 0.4],
  );
  const req = randomUUID(),
    sale = (key, quantity) => store.createBill(shop, key, [{ item: dish.id, quantity }]);
  const [order] = await Promise.all([sale(req, 3), sale(req, 3)]);
  const stock = async () =>
    Object.fromEntries((await store.inventory(shop)).items.map((i) => [i.name, i.quantity]));
  assert.deepEqual(await stock(), { Mushrooms: 0.775, Onion: 0.92, Cloves: 0.9996 });
  assert.equal((await store.inventory(shop)).activity[0].recipes[0].basis, 'draft');
  // A cook replaces the draft while an old worker is still doing an external search.
  await db.collection('menu').updateOne(
    { _id: dish.id },
    {
      $set: {
        recipeWork: { kind: 'measures', status: 'failed' },
      },
      $unset: { 'recipe.measureReview': 1, 'recipe.ingredients.2.estimate': 1 },
    },
  );
  await store.retryRecipe(shop, dish.id);
  let enteredAgain, releaseAgain;
  const started = new Promise((r) => (enteredAgain = r)),
    hold = new Promise((r) => (releaseAgain = r));
  const late = store.runRecipe({
    restaurant: shop,
    enrich: async () => {
      enteredAgain();
      await hold;
      return [];
    },
  });
  await Promise.race([started, late.then(() => assert.fail('Worker exited before searching'))]);
  const changed = (await store.recipeFor(shop, dish.id)).recipe;
  await store.confirmBatch(shop, dish.id, {
    revision: recipeRevision(changed),
    batch: {
      ...draft,
      portions: 4,
      lines: draft.lines.map((i) => ({
        ...i,
        quantity: i.name === 'Mushrooms' ? 320 : i.quantity,
      })),
    },
  });
  releaseAgain();
  await late;
  assert.equal(await store.checkRecipes(shop), null);
  await sale(randomUUID(), 1);
  assert.equal((await stock()).Mushrooms, 0.695);
  const difference = await store.reviewOrder(shop, order.number);
  assert.equal(difference.changes.find((i) => i.name === 'Mushrooms').delta, -0.015);
  await Promise.all([
    store.reviewOrder(shop, order.number, difference.revision),
    store.reviewOrder(shop, order.number, difference.revision),
  ]);
  assert.equal((await stock()).Mushrooms, 0.68);
  const half = await sale(randomUUID(), 0.5);
  await store.recordPayment(shop, half.id, 'upi');
  assert.equal((await stock()).Mushrooms, 0.64);
  const date = new Date(Date.parse(half.created) + 19800000).toISOString().slice(0, 10);
  const usage = await store.dailyUsage(shop, date);
  assert.equal(usage.orders, 3);
  assert.equal(usage.ingredients.find(i => i.name === 'Mushrooms').sales, 0.36);
  assert.deepEqual((await store.dailyUsage('another shop', date)).ingredients, []);
});

test('research distinguishes cited conversions and planning allowances and rejects a mismatched unit', async (t) => {
  const prior = process.env.OPENAI_API_KEY;
  process.env.OPENAI_API_KEY = 'fixture';
  t.after(() => {
    if (prior == null) delete process.env.OPENAI_API_KEY;
    else process.env.OPENAI_API_KEY = prior;
  });
  const structured = [
    {
      index: 7,
      inputAmount: 0.5,
      referenceAmount: 1,
      referenceMetric: 160,
      unit: 'g',
      source: 0,
      basis: 'Half the published chopped-onion cup weight.',
    },
    {
      index: 13,
      inputAmount: 3,
      referenceAmount: 1,
      referenceMetric: 0.5,
      unit: 'g',
      source: null,
      basis: 'A provisional seasoning allowance for three portions.',
    },
    {
      index: 19,
      inputAmount: 2,
      referenceAmount: 1,
      referenceMetric: 1,
      unit: 'ml',
      source: 0,
      basis: 'Wrong dimension.',
    },
  ];
  const recipe = metricRecipe({
    portions: 2,
    ingredients: [
      { name: 'House masala', quantity: 0.5, unit: 'tsp' },
      { name: 'Kashmiri chilli powder', quantity: 0.25, unit: 'tsp' },
      { name: 'Mustard oil', quantity: 2, unit: 'tbsp' },
      { name: 'Ginger garlic paste', quantity: 1, unit: 'tsp' },
      { name: 'House spice powder', quantity: 1, unit: 'tbsp' },
      { name: 'Cook’s measure', quantity: 3, unit: 'ml', kitchen: true },
    ],
  });
  const pantry = [{ _id: 'incorrect-volume-stock', name: 'House masala', unit: 'L' }];
  const targets = measureTargets(recipe, pantry);
  assert.equal(targets.length, 5);
  assert.deepEqual(
    batchDraft(recipe).lines.map((r) => r.quantity),
    [null, null, 30, 5, null, 3],
  );
  for (const target of targets)
    structured.push({
      index: target.index,
      form: ['solid', 'solid', 'liquid', 'paste', 'liquid'][target.index],
      inputAmount: 1,
      referenceAmount: 1,
      referenceMetric: 2,
      referenceUnit: 'tsp',
      unit: target.index <= 1 ? 'g' : 'ml',
      source: 0,
      basis: 'Fixture conversion per teaspoon.',
    });
  const fetcher = async (_url, init) => {
    const req = JSON.parse(init.body);
    if (req.text?.format?.name === 'ingredient_conversion') {
      for (const slot of Object.values(req.text.format.schema.properties))
        assert.deepEqual(Object.keys(slot), ['$ref']);
      return Response.json({
        status: 'completed',
        output: [
          {
            content: [
              {
                type: 'output_text',
                text: JSON.stringify({
                  line_4: {
                    form: 'solid',
                    method: 'gramsPerTeaspoon',
                    value: 2,
                    basis: 'Comparable ground spice.',
                  },
                  line_19: { method: 'unquantified', value: 0, basis: 'Unknown ingredient.' },
                }),
              },
            ],
          },
        ],
      });
    }

    return Response.json({
      status: 'completed',
      output: req.tools
        ? [
            { type: 'web_search_call', status: 'completed' },
            {
              content: [
                {
                  type: 'output_text',
                  text: 'Example finding',
                  annotations: [
                    {
                      type: 'url_citation',
                      url: 'https://example.org/onions',
                      title: 'Example food table',
                    },
                  ],
                },
              ],
            },
          ]
        : [
            {
              content: [
                {
                  type: 'output_text',
                  text: JSON.stringify(
                    Object.fromEntries(
                      structured.map((r) => [
                        'line_' + r.index,
                        { form: 'solid', referenceUnit: 'other', ...r },
                      ]),
                    ),
                  ),
                },
              ],
            },
          ],
    });
  };
  const out = await researchMeasures(
    {
      dish: 'Kadai',
      portions: 3,
      targets: structured
        .slice(0, 3)
        .map((r) => ({ index: r.index, name: 'Seasoning', preferred: 'g' })),
    },
    { fetcher },
  );
  const volumes = await researchMeasures(
    { dish: 'House special', portions: 2, targets },
    { fetcher },
  );
  assert.deepEqual(
    volumes.map((i) => [i.index, i.quantity, i.unit, i.kind, i.stockItem ?? null]),
    [
      [0, 1, 'g', 'reference', null],
      [1, 0.5, 'g', 'reference', null],
      [2, 30, 'ml', 'published', null],
      [3, 5, 'ml', 'published', null],
      [4, 6, 'g', 'planning', null],
    ],
  );
  assert.deepEqual(
    out.map((i) => [i.kind, i.quantity, i.source?.url]),
    [
      ['reference', 80, 'https://example.org/onions'],
      ['planning', 1.5, undefined],
    ],
  );
});

test('refresh preserves a researched piece weight and rechecks a legacy spice volume', async () => {
  const recipe = metricRecipe({
    portions: 2,
    ingredients: [
      { name: 'Cloves', quantity: null, unit: null, sourceMeasure: '2 cloves' },
      { name: 'House powder', quantity: 1, unit: 'tsp' },
    ],
  });
  const key = measureKey(recipe, [
    {
      index: 0,
      name: 'Cloves',
      sourceMeasure: '2 cloves',
      quantity: null,
      unit: null,
      preferred: null,
      stockItem: null,
    },
  ]);
  recipe.ingredients[0].estimate = { quantity: 0.4, unit: 'g', targetKey: key };
  const run = (data, enrich) => fillRecipeMeasures(data, 'Dish', [], enrich, () => new Date());
  const filled = await run(recipe, async ({ targets }) => {
    assert.deepEqual(
      targets.map((t) => t.name),
      ['House powder'],
    );
    return [{ index: 1, quantity: 2.4, unit: 'g', form: 'solid', kind: 'planning' }];
  });
  const cached = await run(filled, () => assert.fail('Duplicate lookup'));
  assert.deepEqual(
    batchDraft(cached).lines.map((i) => i.quantity),
    [0.4, 2.4],
  );
});

test('household conversions recover legacy ranges and milligrams and resume large searches', async () => {
  const old = {
    metricVersion: 2,
    portions: 2,
    ingredients: [
      {
        name: 'Turmeric powder',
        sourceMeasure: '¼ or ½ teaspoon turmeric powder',
        quantity: null,
        unit: null,
      },
      { name: 'Saffron', sourceMeasure: '125 milligrams saffron', quantity: null, unit: null },
      ...Array.from({ length: 10 }, (_, i) => ({ name: 'Blend ' + i, quantity: 5, unit: 'ml' })),
    ],
  };
  const recipe = metricRecipe(old);
  assert.deepEqual(
    batchDraft(recipe)
      .lines.slice(0, 2)
      .map((i) => [i.quantity, i.unit]),
    [
      [1.125, 'g'],
      [0.125, 'g'],
    ],
  );
  const calls = [];
  const enrich = async ({ targets }) => {
    calls.push(targets.map((t) => t.index));
    return targets
      .filter((t) => t.index !== 2)
      .map((t) => ({ index: t.index, quantity: 2, unit: 'g', form: 'solid' }));
  };
  const first = await fillRecipeMeasures(recipe, 'Test', [], enrich, () => new Date(0));
  assert.deepEqual(first.measureReview.remaining, [10, 11]);
  const second = await fillRecipeMeasures(first, 'Test', [], enrich, () => new Date(0));
  assert.deepEqual(calls, [
    [2, 3, 4, 5, 6, 7, 8, 9],
    [10, 11],
  ]);
  assert.equal(+second.measureReview.retryAt, 15 * 60000);
});

test('reuse a cited teaspoon weight across dishes only when the preparation matches', () => {
  const line = {
    name: 'House blend',
    sourceMeasure: '1 tsp house blend, roasted',
    quantity: 5,
    unit: 'ml',
    estimate: {
      kind: 'reference',
      form: 'solid',
      quantity: 2.5,
      unit: 'g',
      source: { url: 'https://example.org/blend' },
    },
  };
  const convert = priorHouseholdWeights([{ ingredients: [line] }]);
  assert.equal(convert({ ...line, volumeMl: 15 }).quantity, 7.5);
  assert.equal(
    convert({ ...line, sourceMeasure: '1 tbsp house blend, packed', volumeMl: 15 }),
    null,
  );
});

test('a known volume left unresolved gets one automatic retry without another refresh', async (t) => {
  const { db, name } = await testDatabase(t),
    store = await openStore(name);
  t.after(() => store.close());
  const {
    menu: [dish],
  } = await store.importMenu('shop', [
    { name: 'Pilau', price: 9000, category: 'Rice', variant: '' },
  ]);
  const recipe = metricRecipe({
    portions: 2,
    ingredients: [{ name: 'House spice blend', quantity: 0.5, unit: 'tsp' }],
  });
  await db
    .collection('menu')
    .updateOne({ _id: dish.id }, { $set: { recipe, recipeWork: { status: 'ready' } } });
  const start = new Date();
  await store.checkRecipes('shop', start);
  let calls = 0;
  const run = (when) =>
    store.runRecipe({
      restaurant: 'shop',
      now: () => when,
      enrich: async () => {
        calls++;
        return [];
      },
    });
  assert.equal(await run(start), true);
  const due = await store.nextRecipeDue('shop');
  assert.equal(+due.dueAt, +start + 15 * 60000);
  assert.equal(await run(start), false);
  assert.equal(await run(due.dueAt), true);
  assert.equal(calls, 2);
  assert.equal(await store.nextRecipeDue('shop'), null);
});
