import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { chromium } from 'playwright-core';
import { createApp } from '../server/app.mjs';
import { testDatabase } from '../server/test-database.mjs';

test('pantry receives manual stock, recorded speech and two reviewed bills, persists and updates a second screen', async (t) => {
  const { name } = await testDatabase(t);
  let scans = 0,
    recordings = 0;
  const { app, close } = await createApp({
    database: name,
    localPhoneOnly: true,
    speech: async (file) => {
      assert.ok(file.size);
      recordings++;
      return 'Two litres of milk';
    },
    drawIngredient: async () =>
      Buffer.from('UklGRiIAAABXRUJQVlA4IBYAAAAwAQCdASoBAAEADsD+JaQAA3AAAAAA', 'base64'),
    understand: async (kind, transcript, context) => {
      if (kind === 'inventoryLabels')
        return { labels: context.labels.map((l) => ({ ...l, category: 'packaged' })) };
      assert.equal(kind, 'inventory');
      assert.equal(transcript, 'Two litres of milk');
      return { mode: 'receive', lines: [{ name: 'Milk', quantity: 2, unit: 'L' }] };
    },
    readInvoice: async (file) => {
      scans++;
      return {
        vendor: 'Market',
        number: file.originalname,
        lines: [
          { name: 'Rice', quantity: 500, unit: 'g', ratePaise: null },
          { name: 'Tomatoes', quantity: 1, unit: 'kg', ratePaise: null },
        ],
      };
    },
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
    args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'],
  });
  t.after(() => browser.close());
  const context = await browser.newContext({
    viewport: { width: 1280, height: 900 },
    permissions: ['microphone'],
  });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const signup = await page.request.post(origin + '/api/auth/signup', {
    data: { phone: '+919000006711', name: 'Tester', businessName: 'Pantry QA', client: 'web' },
  });
  assert.ok(signup.ok(), await signup.text());
  await page.goto(origin);
  await page.getByRole('link', { name: 'Inventory', exact: true }).click();
  await page.getByRole('heading', { name: 'No ingredients recorded yet' }).waitFor();
  const dashboard = page.getByRole('region', { name: 'Stock dashboard' });
  assert.equal(await dashboard.count(), 0);
  await page.getByRole('button', { name: 'Stock diary', exact: true }).click();
  await page.getByText('Your first stock change will appear here.').waitFor();
  await page.getByRole('button', { name: 'Ingredients', exact: true }).click();
  await page.getByRole('button', { name: 'Update stock', exact: true }).click();
  let dialog = page.getByRole('dialog');
  await dialog.getByLabel('Ingredient', { exact: true }).fill('Rice');
  await dialog.getByLabel('Quantity', { exact: true }).fill('5');
  await dialog.getByLabel('Unit', { exact: true }).fill('kg');
  await dialog.getByText('Low-stock alert', { exact: true }).click();
  await dialog.getByLabel('Alert at or below (same unit)').fill('2');
  await dialog.getByRole('button', { name: 'Save stock change' }).click();
  const rice = page.locator('.inv-item-head').filter({ hasText: 'Rice' });
  await rice.getByText('5 kg', { exact: true }).waitFor();
  await dashboard.getByRole('button', { name: 'Rice, 5 kg, on hand' }).waitFor();
  const art = dashboard.locator('.stock-portrait img');
  await art.waitFor();
  const artBox = await art.boundingBox(),
    numberBox = await dashboard.locator('.stock-food-value').boundingBox();
  assert.ok(artBox.x + artBox.width <= numberBox.x || artBox.y + artBox.height <= numberBox.y, 'Portrait must clear its quantity');
  const second = await context.newPage();
  await second.goto(origin + '/#inventory');
  await second.locator('.inv-item-head').getByText('5 kg', { exact: true }).waitFor();
  await page.getByRole('button', { name: 'Update stock', exact: true }).click();
  await dialog.getByRole('button', { name: 'Speak ingredients' }).click();
  const finish = dialog.getByRole('button', { name: 'Finish recording' });
  await finish.waitFor();
  // The encoder needs audio samples before stopping the fake microphone.
  await page.waitForTimeout(450);
  await finish.click();
  await dialog.getByText('“Two litres of milk”').waitFor();
  await dialog.getByRole('button', { name: 'Save stock change' }).click();
  await page.locator('.inv-item-head').getByText('2 L', { exact: true }).waitFor();
  const files = ['A.pdf', 'B.pdf'].map((name) => ({
    name,
    mimeType: 'application/pdf',
    buffer: Buffer.from(name),
  }));
  await page.getByRole('button', { name: 'Vendor bills' }).click();
  await dialog.getByLabel('Vendor bill files').setInputFiles(files);
  const addBills = dialog.getByRole('button', { name: 'Add 2 bills to stock' });
  await addBills.waitFor();
  await dialog.getByLabel('Quantity', { exact: true }).nth(1).fill('2');
  await addBills.click();
  await rice.getByText('6 kg', { exact: true }).waitFor();
  await page
    .locator('.inv-item-head')
    .filter({ hasText: 'Tomatoes' })
    .getByText('3 kg', { exact: true })
    .waitFor();
  await page.getByRole('button', { name: 'Vendor bills' }).click();
  await dialog.getByLabel('Vendor bill files').setInputFiles(files);
  await dialog.getByText(/B.pdf was already added/).waitFor();
  await dialog.getByRole('button', { name: 'Close', exact: true }).click();
  await rice.click();
  await page.getByRole('button', { name: 'Adjust Rice' }).click();
  await dialog.getByRole('button', { name: 'Used', exact: true }).click();
  await dialog.getByLabel('Quantity', { exact: true }).fill('5');
  await dialog.getByRole('button', { name: 'Save stock change' }).click();
  await rice.getByText('1 kg', { exact: true }).waitFor();
  await page.getByRole('button', { name: /^Running low/ }).click();
  assert.equal(await page.locator('.inv-item-head').count(), 1);
  await second.bringToFront();
  await second
    .locator('.inv-item-head')
    .filter({ hasText: 'Rice' })
    .getByText('1 kg', { exact: true })
    .waitFor({ timeout: 22000 });
  await page.getByRole('button', { name: 'Stock diary', exact: true }).click();
  await page.getByText('Used in kitchen', { exact: true }).waitFor();
  await page.getByRole('button', { name: 'Ingredients', exact: true }).click();
  assert.equal(await page.locator('.inv-item-head').count(), 1);
  const liveRice = second.getByRole('button', { name: 'Rice, 1 kg, running low' });
  await liveRice.waitFor({ timeout: 22000 });
  await second.getByLabel('Shelf unit').selectOption('L');
  await second.getByRole('button', { name: 'Milk, 2 L, on hand' }).waitFor();
  await second.getByLabel('Shelf unit').selectOption('all');
  await liveRice.click();
  await second.locator('.stock-reading').getByText('Used 5 kg').waitFor();
  const riceSlider = second.getByRole('slider', { name: 'Explore Rice stock changes' });
  await riceSlider.press('Home');
  await second
    .locator('.stock-reading')
    .getByText(/Balance 5 kg/)
    .waitFor();
  await riceSlider.press('End');
  await second
    .locator('.stock-reading')
    .getByText(/Balance 1 kg/)
    .waitFor();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.reload();
  await rice.getByText('1 kg', { exact: true }).waitFor();
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  const print = await page.locator('.inv-plate img').boundingBox();
  const billsButton = await page.getByRole('button', { name: 'Vendor bills' }).boundingBox();
  assert.ok(print.y + print.height <= billsButton.y, 'Mobile artwork clears the stock actions');
  await page.getByLabel('Find an ingredient').fill('Milk');
  assert.equal(await page.locator('.inv-item-head').count(), 1);
  if (process.env.PANKTI_INVENTORY_PREVIEW_DIR) {
    await page.getByLabel('Find an ingredient').fill('');
    await page.getByLabel('Find an ingredient').blur();
    await page.screenshot({
      path: process.env.PANKTI_INVENTORY_PREVIEW_DIR + '/inventory-mobile.png',
      fullPage: true,
    });
    await second.screenshot({
      path: process.env.PANKTI_INVENTORY_PREVIEW_DIR + '/inventory-desktop.png',
      fullPage: true,
    });
  }
  const receipt = await page.request.post(origin + '/api/inventory/entries', { data: {
    request: crypto.randomUUID(), mode: 'receive', source: 'manual', version: 0,
    lines: ['Salt', 'Flour', 'Butter', 'Lentils', 'Cumin', 'Pepper'].map(name => ({ name, unit: 'kg', quantity: 1 })),
  } });
  assert.ok(receipt.ok(), await receipt.text());
  await page.reload();
  const rail = page.getByRole('group', { name: 'Ingredient shelf' });
  await page.getByRole('button', { name: 'Next shelf' }).click();
  await page.getByText('Shelf 2 of 2').waitFor();
  await rail.focus();
  await rail.press('Home');
  await page.getByText('Shelf 1 of 2').waitFor();
  assert.doesNotMatch(await page.locator('body').innerText(), /order reconciliation|simulated/i);
  await context.close();
  assert.equal(recordings, 1);
  assert.equal(scans, 2);
  assert.deepEqual(errors, []);
});
