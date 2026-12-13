// Browser regression for the Overview report. Build the web app before running.
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import express from 'express';
import { createApp } from '../server/app.mjs';
import { testDatabase } from '../server/test-database.mjs';
import { randomUUID } from 'node:crypto';
const cleanup = [];
const { name, db } = await testDatabase({ after: (f) => cleanup.push(f) });
const { app, close } = await createApp({ database: name, localPhoneOnly: true });
app.use(express.static('apps/web/dist'));
const server = app.listen(0, '127.0.0.1');
await new Promise((r) => server.once('listening', r));
const origin = 'http://127.0.0.1:' + server.address().port;
const browser = await chromium.launch({ channel: 'chrome' });
try {
  const page = await browser.newPage({
    viewport: { width: 1280, height: 980 },
    reducedMotion: 'reduce',
  });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const post = async (p, data) => {
    const r = await page.request.post(origin + '/api' + p, { data });
    assert.ok(r.ok(), await r.text());
    return r.json();
  };
  await post('/auth/signup', {
    phone: '+919000005487',
    name: 'Owner',
    businessName: 'Annapurna Kitchen',
    client: 'web',
  });
  await page.goto(origin);
  await page.getByText('No hourly totals to show for this period.').waitFor();
  assert.equal(await page.locator('.daybook-receipts strong').innerText(), '₹0');
  await page.getByRole('link', { name: 'Add your menu', exact: true }).click();
  await page.waitForURL('**/#menu');
  const { menu } = await post(
    '/menu',
    ['Masala Dosa', 'Filter Coffee', 'Idli Sambar'].map((name, i) => ({
      name,
      category: 'Kitchen',
      price: [12000, 4000, 6000][i],
      variant: '',
    })),
  );
  for (const [name, qty, paid] of [
    ['Masala Dosa', 4, true],
    ['Filter Coffee', 2, true],
    ['Idli Sambar', 3, true],
    ['Masala Dosa', 1, false],
  ]) {
    const { bill } = await post('/bills', {
      request: randomUUID(),
      basket: [{ item: menu.find((d) => d.name === name).id, quantity: qty }],
    });
    if (paid) {
      await post('/bills/' + bill.id + '/payment', { method: 'cash' });
      // Real counter payments span several hours. Place the QA receipts in yesterday's service.
      const yesterday = new Date(Date.now() + 19800000 - 86400000).toISOString().slice(0, 10);
      const hour = { 'Masala Dosa': '12', 'Filter Coffee': '08', 'Idli Sambar': '18' }[name];
      const at = new Date(yesterday + 'T' + hour + ':15:00+05:30').toISOString();
      await db
        .collection('bills')
        .updateOne({ _id: bill.id }, { $set: { created: at, paid: at, 'movements.$[].at': at } });
    }
  }
  await page.goto(origin + '/#overview');
  await page.getByRole('button', { name: 'Refresh ledger' }).click();
  await page.getByText('₹740', { exact: true }).first().waitFor();
  assert.deepEqual(await page.locator('.daybook-totals dd').allTextContents(), [
    '4',
    '3',
    '₹246.67',
  ]);
  assert.match(await page.locator('.daybook-dishes li').first().innerText(), /Masala Dosa/);
  const picked = page.locator('.daybook-plot [aria-checked=true]');
  await picked.focus();
  await page.keyboard.press('Home');
  await page.keyboard.press('ArrowRight');
  assert.match(await picked.getAttribute('aria-label'), /^1 am/);
  await page.getByRole('radio', { name: '8 am, ₹80', exact: true }).click();
  assert.match(await page.locator('.daybook-hour-value').innerText(), /₹80/);
  await page.getByRole('button', { name: 'Next hour' }).click();
  assert.match(await picked.getAttribute('aria-label'), /^9 am/);
  await page.getByRole('button', { name: 'Previous hour' }).click();
  assert.match(await picked.getAttribute('aria-label'), /^8 am, ₹80$/);
  await page.locator('.daybook-bills li button').first().click();
  await page.getByRole('dialog').waitFor();
  await page.getByRole('button', { name: 'Close bill' }).click();
  for (const w of [320, 390, 768, 1280]) {
    await page.setViewportSize({ width: w, height: 980 });
    await page.evaluate(() => window.scrollTo(0, 0));
    assert.ok(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      'overflow ' + w,
    );
    const graph = page.locator('.daybook-graph');
    await graph.locator('img').evaluate(image => image.decode());
    const bounds = await graph.boundingBox();
    for (const key of ['Home', 'End']) {
      await picked.press(key);
      const label = await page.locator('.daybook-hour-value').boundingBox();
      assert.ok(label.x >= bounds.x - 1 && label.x + label.width <= bounds.x + bounds.width + 1,
        'Selected hour stays inside the chart at ' + w + 'px');
    }
    if (process.env.PANKTI_QA_SCREENSHOTS)
      await page.screenshot({
        path: process.env.PANKTI_QA_SCREENSHOTS + '/overview-' + w + '.png',
        fullPage: true,
      });
  }
  await page.locator('.period-picker summary').click();
  await page.getByText('Last 14 days', { exact: true }).click();
  await page.locator('.daybook-receipts strong').waitFor();
  assert.equal(await page.locator('.daybook-receipts strong').innerText(), '₹740');
  // Fill both ranking pages and exercise a bill with only part of its total received.
  const extraNames = ['Vegetable Uttapam', 'Lemon Rice', 'Curd Rice', 'Medu Vada', 'Rava Dosa'];
  const { menu: expanded } = await post(
    '/menu',
    [
      ...menu,
      ...extraNames.map((name) => ({
        name,
        category: 'Kitchen',
        price: 9000,
        variant: '',
      })),
    ].map(({ name, category, price, variant }) => ({ name, category, price, variant })),
  );
  const basket = extraNames.map((name, i) => ({
    item: expanded.find((item) => item.name === name).id,
    quantity: i + 5,
  }));
  const busy = await post('/bills', { request: randomUUID(), basket });
  await post('/bills/' + busy.bill.id + '/payment', { method: 'cash' });
  const partial = await post('/bills', {
    request: randomUUID(),
    basket: [{ item: basket[0].item, quantity: 1 }],
  });
  await post('/bills/' + partial.bill.id + '/payment', {
    method: 'cash',
    received: 3000,
    revision: 0,
  });
  await page.getByRole('button', { name: 'Refresh ledger' }).click();
  await page.getByText('₹60 due', { exact: true }).waitFor();
  const list = page.locator('.daybook-dishes li');
  assert.equal(await list.count(), 4);
  assert.match(await list.first().innerText(), /Rava Dosa/);
  await page.getByRole('button', { name: 'Next dishes' }).click();
  assert.match(await list.last().innerText(), /Filter Coffee/);
  assert.ok(await page.getByRole('button', { name: 'Next dishes' }).isDisabled());
  await page.getByRole('button', { name: 'Previous dishes' }).click();
  assert.ok(await page.getByRole('button', { name: 'Previous dishes' }).isDisabled());
  for (const width of [1280, 768, 390, 320]) {
    await page.setViewportSize({ width, height: 980 });
    const [payment, dishes, bills] = await Promise.all(
      ['.daybook-hours', '.daybook-dishes', '.daybook-bills'].map((selector) =>
        page.locator(selector).boundingBox(),
      ),
    );
    assert.ok(payment.width >= dishes.width, 'Timeline spans the available report width');
    if (width === 1280) {
      assert.equal(dishes.y, bills.y);
      assert.ok(dishes.y >= payment.y + payment.height);
      assert.ok(Math.abs(bills.width - dishes.width) <= 2);
      assert.ok(bills.x > dishes.x + dishes.width);
      if (process.env.PANKTI_QA_SCREENSHOTS)
        await page.locator('.daybook-reports').screenshot({
          path: process.env.PANKTI_QA_SCREENSHOTS + '/reports.png',
        });
    }
    if (width <= 390)
      assert.ok(bills.y >= dishes.y + dishes.height && dishes.y >= payment.y + payment.height - 1);
  }
  await page.locator('.period-picker summary').click();
  await page.getByText('Custom date', { exact: true }).click();
  await page.getByLabel('Business date').fill('2020-03-14');
  await page.locator('.daybook-receipts strong').filter({ hasText: /^₹0$/ }).waitFor();
  await page.locator('.period-picker summary').click();
  await page.locator('.daybook-prep').click();
  await page.waitForURL('**/#prep');
  assert.deepEqual(errors, []);
  console.log(
    'Empty and populated dashboard, paid vs unpaid totals, dish rankings, chart keyboard control, receipt, partial payments, ranking pages, matching columns, period picker, prep navigation, and 4 viewport widths passed.',
  );
} finally {
  await browser.close();
  await new Promise((r) => server.close(r));
  await close();
  for (const f of cleanup) await f();
}
