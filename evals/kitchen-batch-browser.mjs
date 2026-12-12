import { recipeJobs } from '../server/recipe-jobs.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import express from 'express';
import { chromium } from 'playwright-core';
import { createApp } from '../server/app.mjs';
import { testDatabase } from '../server/test-database.mjs';

test('voice-confirm a Mushroom Kadai batch, settle old usage, and compare a shelf count', async (t) => {
  const { name, db } = await testDatabase(t);
  const { app, close } = await createApp({
    database: name,
    localPhoneOnly: true,
    recipeWorker: false,
    drawIngredient: null,
    speech: async (file) => {
      assert.ok(file.size);
      return '300 grams mushrooms makes four plates. Use 12 grams kadai masala instead of cloves and skip cream.';
    },
    understand: async (kind, _, ctx) => {
      if (kind === 'inventoryLabels')
        return { labels: ctx.labels.map((l, index) => ({ ...l, index, category: 'produce' })) };
      assert.equal(kind, 'kitchenBatch');
      assert.deepEqual(ctx.ingredients, ['Button mushrooms', 'Cloves', 'Cream', 'Turmeric powder']);
      return {
        portions: 4,
        question: null,
        changes: [
          { index: 0, name: null, quantity: 300, unit: 'g', mode: 'track' },
          { index: 1, name: null, quantity: null, unit: null, mode: 'omit' },
          { index: 2, name: null, quantity: null, unit: null, mode: 'omit' },
          { index: null, name: 'Kadai masala', quantity: 12, unit: 'g', mode: 'track' },
        ],
      };
    },
  });
  app.use(express.static('apps/web/dist'));
  const server = app.listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  const origin = 'http://127.0.0.1:' + server.address().port;
  t.after(async () => {
    server.closeAllConnections();
    await new Promise((r) => server.close(r));
    await close();
  });
  const browser = await chromium.launch({
    channel: process.env.PANKTI_BROWSER_CHANNEL || undefined,
    args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'],
  });
  t.after(() => browser.close());
  const page = await browser.newPage({
    permissions: ['microphone'],
    viewport: { width: 390, height: 844 },
  });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.stack));
  page.on('response', (r) => {
    if (r.status() >= 400) errors.push(r.status() + ' ' + r.url());
  });
  const post = async (path, data) => {
    const r = await page.request.post(origin + '/api/' + path, { data });
    assert.ok(r.ok(), await r.text());
    return r.json();
  };
  const inventory = async () => (await page.request.get(origin + '/api/inventory')).json();
  await post('auth/signup', {
    phone: '+919000006873',
    name: 'Owner',
    businessName: 'Kitchen QA',
    client: 'web',
  });
  const {
    menu: [dish],
  } = await post('menu', [
    { name: 'Mushroom Kadai', category: 'North Gravy', variant: '', price: 15000 },
  ]);
  await db.collection('menu').updateOne(
    { _id: dish.id },
    {
      $set: {
        recipeWork: { status: 'ready' },
        recipe: {
          metricVersion: 1,
          portions: 3,
          portion: 'plate',
          ingredients: [
            {
              name: 'Button mushrooms',
              quantity: 200,
              maxQuantity: 250,
              unit: 'g',
              sourceMeasure: '200 to 250 grams button mushrooms',
            },
            { name: 'Cloves', quantity: null, unit: null, sourceMeasure: '2 cloves' },
            {
              name: 'Cream',
              quantity: null,
              unit: null,
              sourceMeasure: '1 or 2 tablespoons cream',
            },
            { name: 'Turmeric powder', quantity: 0.25, unit: 'tsp' },
          ],
        },
      },
    },
  );
  await post('inventory/entries', {
    request: randomUUID(),
    mode: 'count',
    source: 'manual',
    version: 0,
    lines: [
      { name: 'Button mushrooms', quantity: 2, unit: 'kg' },
      { name: 'Kadai masala', quantity: 100, unit: 'g' },
      { name: 'Turmeric powder', quantity: 100, unit: 'g' },
    ],
  });
  const order = { request: randomUUID(), basket: [{ item: dish.id, quantity: 2 }] };
  await post('bills', order);
  await page.goto(origin + '/#inventory');
  const panel = page.locator('.inventory-reconcile');
  await panel.getByRole('button', { name: 'Order #1', exact: true }).click();
  await panel.getByRole('button', { name: 'Recipe for Mushroom Kadai' }).click();
  const slip = page.getByRole('dialog');
  await slip.getByText('Looking up…', { exact: true }).first().waitFor();
  const saved = await db.collection('menu').findOne({ _id: dish.id });
  await recipeJobs(db).runRecipe({
    restaurant: saved.restaurant,
    enrich: async ({ targets }) =>
      targets.map((t) => {
        if (t.name === 'Cream')
          return { index: t.index, quantity: 22.5, unit: 'ml', form: 'liquid', kind: 'published' };
        const powder = t.name === 'Turmeric powder';
        return {
          index: t.index,
          quantity: powder ? 0.8 : 0.4,
          unit: 'g',
          form: 'solid',
          kind: 'planning',
          basis: powder
            ? 'Fixture mass per teaspoon of ground turmeric.'
            : 'Test planning allowance for two whole cloves.',
          stockItem: t.stockItem,
        };
      }),
  });
  await slip.getByText('750 mg', { exact: true }).waitFor({ timeout: 15000 });
  await slip.getByText('22.5 ml', { exact: true }).waitFor();
  await slip.getByText('400 mg', { exact: true }).waitFor({ timeout: 15000 });
  assert.doesNotMatch(await slip.innerText(), /Reference estimate|planning allowance|Fixture mass/);
  await slip.getByRole('button', { name: 'Review kitchen batch' }).click();
  assert.equal(await slip.getByLabel('Batch quantity for Button mushrooms').inputValue(), '225');
  await slip.getByRole('button', { name: 'Describe your batch' }).click();
  await page.waitForTimeout(450);
  await slip.getByRole('button', { name: 'Finish recording' }).click();
  await slip
    .getByText('Review the batch below, then confirm it.')
    .waitFor({ timeout: 10000 })
    .catch(async (e) => {
      throw Error(
        e.message +
          ' · ' +
          errors.join(' / ') +
          ' · ' +
          (await page.locator('body').innerText()).slice(-1200),
      );
    });
  assert.equal(await slip.getByLabel('Portions made per batch').inputValue(), '4');
  assert.equal(await slip.getByLabel('Tracking for Cloves').inputValue(), 'omit');
  assert.equal((await inventory()).items[0].quantity, 1.85);
  await slip.getByRole('button', { name: 'Confirm kitchen batch' }).click();
  await panel.getByText('Kadai masala · 100 g → 94 g').waitFor();
  await panel.getByRole('button', { name: 'Apply reviewed difference' }).click();
  await panel.getByText('Stock diary updated.').waitFor();
  await post('bills', order);
  let stock = await inventory();
  assert.deepEqual(
    stock.items.map((i) => i.quantity),
    [1.85, 0.094, 0.099625],
  );
  await post('bills', { ...order, request: randomUUID() });
  stock = await inventory();
  assert.deepEqual(
    stock.items.map((i) => i.quantity),
    [1.7, 0.088, 0.09925],
  );
  await post('inventory/entries', {
    request: randomUUID(),
    mode: 'count',
    source: 'manual',
    version: stock.version,
    lines: [{ name: 'Button mushrooms', quantity: 1.6, unit: 'kg' }],
  });
  await page.reload();
  await page.getByRole('button', { name: 'Stock diary', exact: true }).click();
  await page.getByText(/Expected 1.7 kg · counted 1.6 kg · difference -100 g/).waitFor();
});
