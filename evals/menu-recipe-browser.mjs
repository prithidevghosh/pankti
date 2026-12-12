import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { chromium } from 'playwright-core';
import { createApp } from '../server/app.mjs';
import { testDatabase } from '../server/test-database.mjs';
import { recipeJobs } from '../server/recipe-jobs.mjs';

const live = process.env.PANKTI_LIVE_RECIPE_TEST === '1';
test('menu photo to published recipe, including refresh and saved portion mapping', async (t) => {
  const { name, db } = await testDatabase(t);
  const dish = { name: 'Dal khichdi', category: 'Indian mains', variant: '', price: 9500 };
  let wakes = 0;
  const { app, close } = await createApp({
    database: name,
    localPhoneOnly: true,
    recipeWorker: live,
    wakeRecipes: live
      ? undefined
      : async () => {
          wakes++;
        },
    scan: async () => [dish],
  });
  app.use(express.static('apps/web/dist'));
  const server = app.listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  const origin = 'http://127.0.0.1:' + server.address().port;
  t.after(async () => {
    await new Promise((r) => server.close(r));
    await close();
  });
  const browser = await chromium.launch({
    channel: process.env.PANKTI_BROWSER_CHANNEL || undefined,
  });
  t.after(() => browser.close());
  const context = await browser.newContext();
  const page = await context.newPage();
  const signup = await page.request.post(origin + '/api/auth/signup', {
    data: { phone: '+919000006861', name: 'Tester', businessName: 'Recipe QA', client: 'web' },
  });
  assert.ok(signup.ok(), await signup.text());
  await page.goto(origin + '/#menu');
  await page.getByLabel('Menu photos').setInputFiles({
    name: 'sample.png',
    mimeType: 'image/png',
    buffer: Buffer.from('scanner fixture'),
  });
  await page.getByRole('button', { name: 'Save to menu' }).click();
  const toggle = page.getByRole('button', { name: 'Recipe for Dal khichdi', exact: true });
  await toggle.click();
  await page.getByText('Waiting for the recipe lookup.').waitFor();
  const jobs = recipeJobs(db);
  const stored = await db.collection('menu').findOne({ name: dish.name });
  const checked = page.waitForResponse(
    (r) => r.url().endsWith('/menu/recipes/check') && r.status() === 202,
  );
  await page.reload();
  await checked;
  assert.deepEqual((await jobs.nextRecipeDue(stored.restaurant)).dueAt, stored.recipeWork.dueAt);
  if (!live) {
    let entered,
      release,
      calls = 0;
    const active = new Promise((resolve) => {
      entered = resolve;
    });
    const gate = new Promise((resolve) => {
      release = resolve;
    });
    const run = jobs.runRecipe({
      restaurant: stored.restaurant,
      now: () => stored.recipeWork.dueAt,
      lookup: async () => {
        calls++;
        entered();
        await gate;
        return {
          portions: 2,
          portion: 'Bowl',
          ingredients: [
            { name: 'Rice', quantity: 100, unit: 'g', note: null },
            { name: 'Finely chopped red onions for the masala and garnish', quantity: 137.5, unit: 'g' },
          ],
          source: { title: 'Test source', url: 'https://example.org/recipe' },
        };
      },
    });
    await active;
    const previous = wakes;
    const second = await context.newPage();
    try {
      const checks = [page, second].map((tab) =>
        tab.waitForResponse((r) => r.url().endsWith('/menu/recipes/check') && r.status() === 202),
      );
      await Promise.all([page.reload(), second.goto(origin + '/#menu')]);
      const results = await Promise.all(checks);
      for (const result of results) assert.equal((await result.json()).scheduled, false);
      assert.equal(wakes, previous);
    } finally {
      release();
      await run;
      await second.close();
    }
    assert.equal(calls, 1);
  }
  await toggle.click();
  await page
    .getByRole('button', { name: 'Review kitchen batch' })
    .waitFor({ timeout: live ? 420000 : 15000 });
  const final = await jobs.recipeFor(stored.restaurant, stored._id);
  assert.equal(final.recipeWork.status, 'ready');
  assert.ok(final.recipe.portions > 0);
  assert.ok(final.recipe.ingredients.length);
  const slip = page.getByRole('dialog');
  assert.equal(await slip.locator('a').count(), 0);
  if (!live) {
    const qty = slip.getByText('137.5 g', { exact: true });
    for (const width of [320, 390, 1280]) {
      await page.setViewportSize({ width, height: 800 });
      assert.ok(await qty.evaluate((cell) => {
        const range = document.createRange();
        range.selectNodeContents(cell);
        const rects = range.getClientRects();
        const ticket = cell.closest('dialog').getBoundingClientRect();
        return rects.length === 1 && rects[0].right <= ticket.right &&
          rects[0].left >= cell.previousElementSibling.getBoundingClientRect().right;
      }), 'Quantity should fit on one line beside the ingredient at ' + width + 'px');
    }
    await page.getByRole('button', { name: 'One portion', exact: true }).click();
    await page.getByText('50 g', { exact: true }).waitFor();
    await page.getByRole('button', { name: 'Full batch', exact: true }).click();
    await page.getByText('100 g', { exact: true }).waitFor();
  }
  if (live) console.log('Live dal khichdi:', JSON.stringify(final.recipe));
  const refreshed = page.waitForResponse(
    (r) => r.url().endsWith('/menu/recipes/check') && r.status() === 202,
  );
  await page.reload();
  await refreshed;
  await toggle.click();
  await page.getByRole('button', { name: 'Review kitchen batch' }).waitFor();
  assert.equal(await jobs.nextRecipeDue(stored.restaurant), null);
  await page.close();
});
