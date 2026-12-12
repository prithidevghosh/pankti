import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import express from 'express';
import { chromium } from 'playwright-core';
import { createApp } from '../server/app.mjs';
import { testDatabase } from '../server/test-database.mjs';

// At a snap point, hiding the other leaves must not change a single visible pixel.
async function checkLeafPaint(page, book, index, width) {
  const rail = book.getByLabel('Menu leaves');
  await page.waitForFunction(i => {
    const node = document.querySelector('.book-rail');
    return Math.abs(node.scrollLeft - node.children[i].offsetLeft) <= 1;
  }, index);
  await page.evaluate(() => document.fonts.ready);
  const visible = await rail.screenshot();
  const isolated = await rail.screenshot({ style: '.book-leaf[inert] { visibility: hidden !important; }' });
  assert.ok(visible.equals(isolated), 'Another menu page paints over page ' + (index + 1) + ' at ' + width + 'px');
}

test('page through the menu, edit a recipe slip and see a replayed bill use stock once', async (t) => {
  const { name, db } = await testDatabase(t);
  const { app, close } = await createApp({
    database: name,
    localPhoneOnly: true,
    recipeWorker: false,
    drawIngredient: null,
    understand: async (_task, _text, ctx) => ({
      labels: ctx.labels.map((row, index) => ({ ...row, index, category: 'grain' })),
    }),
  });
  app.use(express.static('apps/web/dist'));
  const server = app.listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  t.after(async () => {
    await new Promise((r) => server.close(r));
    await close();
  });
  const origin = 'http://127.0.0.1:' + server.address().port;
  const browser = await chromium.launch({
    channel: process.env.PANKTI_BROWSER_CHANNEL || undefined,
  });
  t.after(() => browser.close());
  const context = await browser.newContext({
    viewport: { width: 1600, height: 900 },
    reducedMotion: 'no-preference',
  });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  async function post(path, data) {
    const response = await page.request.post(origin + '/api/' + path, { data });
    assert.ok(response.ok(), await response.text());
    return response.json();
  }
  await post('auth/signup', {
    phone: '+919000006862',
    name: 'Owner',
    businessName: 'Deccan Lunch Home',
    client: 'web',
  });
  const names = [
    'Dal khichdi',
    'Jeera rice',
    'Lemon rice',
    'Masala bhat',
    'Peas pulao',
    'Tamarind rice',
    'Chapati',
  ];
  const { menu } = await post(
    'menu',
    names.map((name, i) => ({
      name,
      category: i < 6 ? 'Rice kitchen' : 'Tawa breads',
      variant: '',
      price: (90 + i * 5) * 100,
    })),
  );
  const dish = menu.find((i) => i.name === 'Dal khichdi');
  await db.collection('menu').updateOne(
    { _id: dish.id },
    {
      $set: {
        recipeWork: { status: 'ready' },
        recipe: {
          portions: 2,
          portion: 'One bowl',
          source: { title: 'Kitchen test recipe', url: 'https://example.org/recipe' },
          ingredients: [
            { name: 'Rice', quantity: 100, unit: 'g' },
            { name: 'Onion', quantity: 1, unit: 'pieces' },
          ],
        },
      },
    },
  );
  await post('inventory/entries', {
    request: randomUUID(),
    mode: 'receive',
    source: 'manual',
    version: 0,
    lines: [{ name: 'Rice', quantity: 1, unit: 'kg' }],
  });
  await page.goto(origin + '/#menu');
  const book = page.getByRole('region', { name: 'Your menu', exact: true });
  const nav = book.getByRole('navigation', { name: 'Menu pages' });
  await nav.getByText('1 / 3').waitFor();
  if (process.env.PANKTI_MENU_PREVIEW)
    await book.screenshot({ path: process.env.PANKTI_MENU_PREVIEW + '-desktop.png' });
  await nav.getByRole('button', { name: 'Next menu page' }).click();
  await book.getByRole('button', { name: 'Edit Tamarind rice' }).waitFor();
  await checkLeafPaint(page, book, 1, 1600);
  await book.getByLabel('Jump to menu section').selectOption('Tawa breads');
  await book.getByRole('button', { name: 'Edit Chapati' }).waitFor();
  await checkLeafPaint(page, book, 2, 1600);
  await page.setViewportSize({ width: 390, height: 844 });
  await book.getByLabel('Menu leaves').focus();
  await page.keyboard.press('Home');
  await nav.getByText('1 / 3').waitFor();
  await book.getByLabel('Menu leaves').hover();
  await page.mouse.wheel(390, 0);
  await nav.getByText('2 / 3').waitFor();
  await checkLeafPaint(page, book, 1, 390);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await nav.getByRole('button', { name: 'Previous menu page' }).click();
  await nav.getByText('1 / 3').waitFor();
  // A conventional vertical wheel also turns the next page.
  await book.getByLabel('Menu leaves').hover();
  await page.mouse.wheel(0, 100);
  await nav.getByText('2 / 3').waitFor();
  await nav.getByRole('button', { name: 'Previous menu page' }).click();
  await nav.getByText('1 / 3').waitFor();
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
  if (process.env.PANKTI_MENU_PREVIEW)
    await book.screenshot({ path: process.env.PANKTI_MENU_PREVIEW + '-mobile.png' });
  await book.getByRole('button', { name: 'Recipe for Dal khichdi' }).click();
  const slip = page.getByRole('dialog', { name: 'Recipe slip for Dal khichdi' });
  await slip.getByText('Looking up…').first().waitFor();
  if (process.env.PANKTI_MENU_PREVIEW)
    await slip.screenshot({ path: process.env.PANKTI_MENU_PREVIEW + '-slip.png' });
  await slip.getByRole('button', { name: 'Review kitchen batch' }).click();
  await slip.locator('.batch-row summary').filter({hasText:'Rice'}).click();
  await slip.getByLabel('Batch quantity for Rice').fill('120');
  await slip.getByRole('button', { name: 'Confirm kitchen batch' }).click();
  await slip.getByText('120 g', { exact: true }).waitFor();
  await slip.getByRole('button', { name: 'One portion' }).click();
  await slip.getByText('60 g', { exact: true }).waitFor();
  await page.keyboard.press('Escape');
  assert.equal(
    await book
      .getByRole('button', { name: 'Recipe for Dal khichdi' })
      .evaluate((n) => n === document.activeElement),
    true,
  );
  await page.goto(origin + '/#inventory');
  const balances = page.getByRole('region', { name: 'Ingredient balances' });
  await balances.getByText('1 kg', { exact: true }).waitFor();
  const order = {
    request: randomUUID(),
    basket: [{ item: dish.id, quantity: 3 }],
    serviceChannel: 'dine-in',
  };
  const sales = await Promise.all([post('bills', order), post('bills', order)]);
  assert.equal(sales[0].bill.id, sales[1].bill.id);
  await balances.getByText('820 g', { exact: true }).waitFor({ timeout: 23000 });
  await page.getByRole('button', { name: 'Stock diary', exact: true }).click();
  const diary = page.getByRole('region', { name: 'Stock diary' });
  assert.equal(await diary.getByText('Order #1', { exact: true }).count(), 1);
  await diary.getByText('-180 g', { exact: true }).waitFor();
  await diary.getByText('Needs attention (1)').click();
  await diary.getByText(/set a batch measure for Onion/).waitFor();
  assert.deepEqual(errors, []);
});
