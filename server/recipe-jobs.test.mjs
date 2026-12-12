import test from 'node:test';
import assert from 'node:assert/strict';
import { openStore } from './store.mjs';
import { testDatabase } from './test-database.mjs';
import { metricRecipe } from './services/metric-recipe.mjs';
import { menuDelay } from './recipe-jobs.mjs';
import { readRecipeCards } from './services/recipe-card.mjs';
import { researchRecipe } from './services/recipe-research.mjs';

const dish = { name: 'Khichdi', variant: '', category: 'Mains', price: 8000 };
const mapping = {
  portions: 2,
  portion: '1 bowl',
  ingredients: [{ name: 'Rice', quantity: 100, unit: 'g', note: null }],
  source: { title: 'Example recipe', url: 'https://example.org/khichdi' },
};

test('menu writes debounce and cached recipes survive refresh, duplicates, availability and price edits', async (t) => {
  const { name, db } = await testDatabase(t);
  const wakes = [];
  const store = await openStore(name, {
    wakeRecipes: async (shop, next) => wakes.push({ shop, next }),
  });
  t.after(() => store.close());
  const before = Date.now();
  const result = await store.importMenu('a', [dish]);
  const id = result.menu[0].id;
  assert.equal(result.added, 1);
  assert.equal(wakes.length, 1);
  const original = wakes[0].next.dueAt;
  assert.ok(+original >= before + menuDelay && +original <= Date.now() + menuDelay);
  assert.equal((await store.importMenu('a', [dish])).added, 0);
  await Promise.all([store.checkRecipes('a'), store.checkRecipes('a')]);
  assert.deepEqual((await store.nextRecipeDue('a')).dueAt, original);
  let calls = 0;
  const run = (at) =>
    store.runRecipe({
      restaurant: 'a',
      now: () => new Date(at),
      lookup: async () => {
        calls++;
        return mapping;
      },
    });
  assert.equal(await run(+original - 1), false);
  await Promise.all([run(+original), run(+original)]);
  assert.equal(calls, 1);
  assert.deepEqual((await store.recipeFor('a', id)).recipe, {...mapping, metricVersion: 1});
  assert.equal(await store.recipeFor('b', id), null);
  await store.editMenu('a', id, { ...dish, price: 12000 });
  await store.setAvailability('a', [{ item: id, available: false }]);
  await store.saveMenu('a', [dish]);
  assert.equal(await store.checkRecipes('a'), null);
  assert.equal(wakes.length, 1);
  const edited = { ...dish, variant: '250 g' };
  await store.editMenu('a', id, edited);
  assert.equal(wakes.length, 2);
  assert.equal((await store.recipeFor('a', id)).recipe, undefined);
  // A new menu revision wins even if the original network call finishes last.
  let release, started;
  const claimed = new Promise((r) => {
    started = r;
  });
  const slow = store.runRecipe({
    restaurant: 'a',
    now: () => wakes.at(-1).next.dueAt,
    lookup: async () => {
      started();
      return new Promise((r) => {
        release = r;
      });
    },
  });
  await claimed;
  await store.editMenu('a', id, { ...edited, variant: '500 g' });
  release(mapping);
  await slow;
  assert.equal((await store.recipeFor('a', id)).recipeWork.status, 'queued');
  assert.equal((await store.recipeFor('a', id)).recipe, undefined);
  await db.collection('menu').updateOne({ _id: id }, { $unset: { recipeWork: '' } });
  const legacyDate = new Date();
  assert.deepEqual((await store.checkRecipes('a', legacyDate)).dueAt, legacyDate);
  await store.runRecipe({ restaurant: 'a', now: () => legacyDate, lookup: async () => null });
  assert.equal((await store.recipeFor('a', id)).recipeWork.status, 'needs-review');
  assert.equal(await store.checkRecipes('a'), null);
  assert.equal((await store.retryRecipe('a', id)).matchedCount, 1);
  for (let i = 0; i < 3; i++) {
    const { dueAt } = await store.nextRecipeDue('a');
    await store.runRecipe({
      restaurant: 'a',
      now: () => dueAt,
      lookup: async () => {
        throw Error('offline');
      },
    });
  }
  assert.equal((await store.recipeFor('a', id)).recipeWork.status, 'failed');
  assert.equal(await store.nextRecipeDue('a'), null);
});

test('lookup requires a real search and binds structured batch amounts to a cited recipe', async (t) => {
  // No network or real key is used in this provider-contract test.
  const original = process.env.OPENAI_API_KEY;
  process.env.OPENAI_API_KEY = 'fixture';
  t.after(() => {
    if (original === undefined) delete process.env.OPENAI_API_KEY;
    else process.env.OPENAI_API_KEY = original;
  });
  let checked = false;
  function fake(search, formatted) {
    return async (_url, init) => {
      const body = JSON.parse(init.body);
      if (body.tools) {
        assert.equal(body.tool_choice, 'required');
        assert.deepEqual(body.tools, [{ type: 'web_search' }]);
        assert.equal(JSON.parse(body.input).name, dish.name);
        return Response.json({ status: 'completed', output: search });
      }
      checked = true;
      return Response.json({
        status: 'completed',
        output: [{ content: [{ type: 'output_text', text: JSON.stringify(formatted) }] }],
      });
    };
  }
  const search = [
    { type: 'web_search_call', status: 'completed' },
    {
      content: [
        {
          type: 'output_text',
          text: '2 portions',
          annotations: [{ type: 'url_citation', ...mapping.source }],
        },
      ],
    },
  ];
  const readCards = async () => [{ name: 'Khichdi', yield: '2 servings', lines: ['100 g rice'] }];
  const formatted = {
    sourceId: 0,
    recipe: {
      portions: 2,
      portion: '1 bowl',
      ingredients: mapping.ingredients.map((i) => ({ ...i, sourceLine: 0 })),
    },
  };
  const actual = await researchRecipe(dish, { readCards, fetcher: fake(search, formatted) });
  assert.ok(checked);
  assert.equal(actual.ingredients[0].sourceMeasure, '100 g rice');
  await assert.rejects(
    researchRecipe(dish, {
      readCards: async () => [{ yield: '2', lines: ['100 g rice', 'salt to taste'] }],
      fetcher: fake(search, formatted),
    }),
    /Incomplete publisher/,
  );
  assert.equal(actual.portions, 2);
  assert.deepEqual(actual.source, mapping.source);
  assert.equal(await researchRecipe(dish, { readCards, fetcher: fake(search.slice(0, 1)) }), null);
  await assert.rejects(
    researchRecipe(dish, { readCards, fetcher: fake(search.slice(1), formatted) }),
    /search did not complete/,
  );
  await assert.rejects(
    researchRecipe(dish, { readCards, fetcher: fake(search, { ...formatted, sourceId: 10 }) }),
  );
  await assert.rejects(
    researchRecipe(dish, {
      readCards,
      fetcher: fake(search, { ...formatted, recipe: { ...formatted.recipe, portions: 0 } }),
    }),
  );
});

test('concurrent refreshes and duplicate worker deliveries search one dish at a time per shop', async (t) => {
  const { name, db } = await testDatabase(t);
  const first = await openStore(name),
    second = await openStore(name);
  t.after(async () => {
    await first.close();
    await second.close();
  });
  await first.importMenu('shop', [dish, { ...dish, name: 'Dosa' }]);
  await first.importMenu('other', [dish]);
  const now = new Date(Date.now() + menuDelay + 1000);
  const searched = [];
  let entered, release;
  const active = new Promise((r) => {
    entered = r;
  });
  const initial = first.runRecipe({
    restaurant: 'shop',
    now: () => now,
    lookup: async (item) => {
      searched.push(item.name);
      entered();
      await new Promise((r) => {
        release = r;
      });
      return mapping;
    },
  });
  await active;
  // Simulate a pre-feature item discovered during the active lookup.
  await db
    .collection('menu')
    .insertOne({ _id: 'legacy', restaurant: 'shop', label_key: 'legacy', ...dish, name: 'Idli' });
  await Promise.all(
    Array.from({ length: 6 }, async () => {
      assert.equal(await second.checkRecipes('shop', now), null);
      assert.equal(
        await second.runRecipe({
          restaurant: 'shop',
          now: () => now,
          lookup: async () => assert.fail('duplicate search'),
        }),
        false,
      );
    }),
  );
  assert.equal(searched.length, 1);
  assert.equal(
    await second.runRecipe({ restaurant: 'other', now: () => now, lookup: async () => mapping }),
    true,
  );
  release();
  assert.equal(await initial, true);
  const next = () =>
    second.runRecipe({
      restaurant: 'shop',
      now: () => now,
      lookup: async (item) => {
        searched.push(item.name);
        return mapping;
      },
    });
  assert.equal(await next(), true);
  assert.equal(await next(), true);
  assert.equal(await next(), false);
  assert.deepEqual(searched.sort(), ['Dosa', 'Idli', 'Khichdi']);
  assert.equal(await second.checkRecipes('shop', now), null);
});

test('publisher recipe cards preserve the complete ingredient list and yield', () => {
  const body = JSON.stringify({
    '@graph': [
      {
        '@type': 'Recipe',
        name: 'Dal',
        recipeYield: ['2', '2 bowls'],
        recipeIngredient: ['100 g dal', 'Salt to taste'],
      },
    ],
  });
  assert.deepEqual(readRecipeCards('<script type="application/ld+json">' + body + '</script>'), [
    { name: 'Dal', yield: '2 / 2 bowls', lines: ['100 g dal', 'Salt to taste'] },
  ]);
});

test('source quantities and printed batch yields are preserved before scaling a single portion', async () => {
  const { ingredientName, publisherMeasure, printedServings } = await import(
    './services/recipe-measures.mjs'
  );
  assert.equal(printedServings('4 / 4 servings'), 4);
  assert.equal(ingredientName('150 g rice, short or medium grain'), 'rice');
  assert.equal(ingredientName('½ tsp turmeric'), 'turmeric');
  for (const [s, q, u] of [
    ['95 g rice', 95, 'g'],
    ['1½ cups dal', 1.5, 'cups'],
    ['1 1/2 tbsp ghee', 1.5, 'tbsp'],
    ['2 tomatoes', 2, 'pcs'],
    ['¼ teaspoon turmeric', 0.25, 'teaspoon'],
  ]) {
    const m = publisherMeasure(s, 'tomato');
    assert.equal(m.quantity, q);
    assert.equal(m.unit, u);
  }
  assert.equal(publisherMeasure('1 to 2 tsp chilli').maxQuantity, 2);
  assert.equal(publisherMeasure('Salt to taste').quantity, null);
  assert.equal(publisherMeasure('2 x 400g cans').quantity, null);
});

test('publisher equivalents, kitchen volume conventions, ranges and unweighed pieces', () => {
  const rows = [
    { name: 'Flour', quantity: 2, unit: 'cups', sourceMeasure: '2 cups (250 grams) flour' },
    { name: 'Milk', quantity: 0.5, unit: 'cup' },
    { name: 'Oil', quantity: 1, unit: 'tablespoon' },
    { name: 'Salt', quantity: 0.5, maxQuantity: 1, unit: 'teaspoon' },
    { name: 'Onion', quantity: 2, unit: 'pcs' },
    { name: 'Rice', quantity: 1, unit: 'kg' },
    { name: 'Water', quantity: 1, unit: 'L' },
    { name: 'Oil', quantity: 1, unit: 'cup', sourceMeasure: '1 cup plus 2 tablespoons oil' },
  ];
  const recipe = metricRecipe({ ingredients: rows });
  assert.deepEqual(
    recipe.ingredients.map((i) => [i.quantity, i.unit]),
    [
      [250, 'g'],
      [120, 'ml'],
      [15, 'ml'],
      [2.5, 'ml'],
      [null, null],
      [1, 'kg'],
      [1, 'L'],
      [null, null],
    ],
  );
  assert.equal(recipe.ingredients[3].maxQuantity, 5);
  assert.equal(recipe.ingredients[4].sourceMeasure, '2 pcs');
  assert.deepEqual(metricRecipe(recipe), recipe);
});
