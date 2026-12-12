import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import express from 'express';
import { chromium } from 'playwright-core';
import { createApp } from '../server/app.mjs';
import { testDatabase } from '../server/test-database.mjs';
import { publishLedger } from '../forecast/publish-ledger.mjs';

test('issue bills, generate a CPU forecast for this shop, open the service sheet and save it', async t => {
  const { name, db } = await testDatabase(t);
  const serviceStart = Date.parse('2024-05-17T00:00:00+05:30');
  let clock = serviceStart - 8 * 3600000;
  const readServiceWeather = async () => ({status: 'available', provider: 'OpenWeather',
    rainMm: 7, temperatureC: 29, rainProbability: 0.6, retrievedAt: new Date(clock).toISOString()});
  const forecastOptions = { now: () => clock, readServiceWeather, python: process.env.PANKTI_FORECAST_PYTHON || 'python3' };
  const { app, close } = await createApp({ database: name, localPhoneOnly: true, forecastOptions, readServiceWeather });
  app.use(express.static('apps/web/dist'));
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  const origin = 'http://127.0.0.1:' + server.address().port;
  t.after(async () => {
    await new Promise(resolve => server.close(resolve));
    await close();
  });
  const browser = await chromium.launch({ channel: process.env.PANKTI_BROWSER_CHANNEL || undefined });
  t.after(() => browser.close());

  async function createOwner(phone, businessName, items) {
    const page = await browser.newPage();
    const response = await page.request.post(origin + '/api/auth/signup', {
      data: { phone, name: 'QA owner', businessName, client: 'web', location: { latitude: 21.0, longitude: 75.56, region: 'Maharashtra' } },
    });
    assert.ok(response.ok(), await response.text());
    const added = await page.request.post(origin + '/api/menu', {
      data: items.map(name => ({ name, price: 8000, category: 'Mains', variant: '' })),
    });
    assert.ok(added.ok(), await added.text());
    const { menu } = await added.json();
    const { restaurant } = await (await page.request.get(origin + '/api/workspace')).json();
    return { page, restaurant, menu: Object.fromEntries(menu.map(dish => [dish.name, dish.id])) };
  }

  async function issue(owner, created, quantities, serviceChannel = 'dine-in') {
    const basket = Object.entries(quantities).map(([name, quantity]) => ({ item: owner.menu[name], quantity }));
    const response = await owner.page.request.post(origin + '/api/bills', { data: { request: randomUUID(), basket, serviceChannel } });
    assert.equal(response.status(), 201, await response.text());
    const { bill } = await response.json();
    // Place the issued test bill on a historical service day in this isolated database.
    const write = await db.collection('bills').updateOne(
      { _id: bill.id, restaurant: owner.restaurant.id }, { $set: { created: new Date(created).toISOString() } },
    );
    assert.equal(write.modifiedCount, 1);
  }

  const owner = await createOwner('+919100000001', 'Ledger QA Kitchen', ['Daily thali', 'Seasonal special', 'Later special']);
  const other = await createOwner('+919100000002', 'Separate counter', ['Unrelated dish']);
  for (let day = 1; day <= 16; day++) {
    const quantities = { 'Daily thali': day % 7 + 2.25 };
    if (day === 16) quantities['Seasonal special'] = 1;
    await issue(owner, '2024-05-' + String(day).padStart(2, '0') + 'T12:00:00+05:30', quantities);
  }
  const options = { db, restaurant: owner.restaurant.id, asOf: '2024-05-16', ...forecastOptions };
  const card = await owner.page.request.get(origin + '/api/prep/weather');
  assert.equal((await card.json()).weather.rainMm, 7);
  clock = serviceStart + 4 * 3600000;
  const first = await publishLedger(options);
  await issue(owner, '2024-05-17T04:00:00+05:30', { 'Daily thali': 99, 'Later special': 70 });
  await issue(other, '2024-05-15T12:00:00+05:30', { 'Unrelated dish': 99 });
  await issue(owner, '2024-05-15T14:00:00+05:30', { 'Later special': 50 }, 'delivery');
  await issue(owner, '2024-05-15T16:00:00+05:30', { 'Later special': 50 }, 'takeaway');
  const second = await publishLedger(options);
  assert.deepEqual(second, first);
  assert.equal(await db.collection('prep_forecasts').countDocuments(), 1);

  const endpoint = origin + '/api/prep/next';
  const record = await (await owner.page.request.get(endpoint)).json();
  assert.equal(record.demo, false);
  assert.ok(record.nextService.dishes.some(dish => Number.isFinite(dish.expectedPortions) && dish.typicalMethod));
  assert.equal(new Set(record.nextService.forecasts.map(row => row.horizon)).size, 7);
  assert.ok(record.nextService.forecasts.some(row => row.method_used === 'insufficient history' && !row.auto_order_allowed));
  assert.equal(record.nextService.date, '2024-05-17');
  assert.equal(record.nextService.asOf, options.asOf);
  assert.equal(record.scorecard, null);
  assert.match(record.source, /Ledger QA Kitchen/);
  assert.equal(record.nextService.context.weather.rainMm, 7);
  assert.equal(record.nextService.context.calendar.status, 'available');
  assert.ok(record.nextService.dishes.some(d => d.name === 'Daily thali' && d.method === 'M1'));
  assert.ok(record.nextService.dishes.every(d => d.name !== 'Later special' && d.name !== 'Unrelated dish'));
  if (record.nextService.dishes.some(d => d.name === 'Seasonal special')) {
    const sparse = record.nextService.dishes.find(d => d.name === 'Seasonal special');
    assert.notEqual(sparse.method, 'M1');
  }
  await owner.page.goto(origin + '/#prep');
  await owner.page.getByRole('heading', { name: 'Kitchen prep sheet' }).waitFor();
  await owner.page.getByText('Typical sales', { exact: true }).first().waitFor();
  await owner.page.getByText('Customize service', { exact: true }).click();
  await owner.page.getByRole('button', { name: /^Smaller / }).click();
  const batch = owner.page.getByRole('spinbutton', { name: 'Batch portions for Daily thali' });
  await batch.fill('6.25');
  await owner.page.getByRole('button', { name: 'Save kitchen plan' }).click();
  await owner.page.getByText('Kitchen plan saved', { exact: true }).waitFor();
  await owner.page.reload();
  assert.equal(await batch.inputValue(), '6.25');
  // The button must see newly issued dine-in quantities from the completed service.
  await issue(owner, '2024-05-16T20:00:00+05:30', { 'Daily thali': 40 });
  const refresh = owner.page.getByRole('button', { name: 'Refresh prediction' });
  const result = owner.page.waitForResponse(r => r.url().endsWith('/api/prep/refresh') && r.request().method() === 'POST', { timeout: 10 * 60000 });
  await refresh.click();
  await owner.page.getByRole('button', { name: 'Forecasting…', disabled: true }).waitFor();
  const refreshed = await result;
  assert.ok(refreshed.ok(), await refreshed.text());
  const updated = await refreshed.json();
  await owner.page.getByText(/Updated .*Daily item forecast/).waitFor();
  const newDish = updated.nextService.dishes.find(d => d.name === 'Daily thali');
  const oldDish = record.nextService.dishes.find(d => d.name === 'Daily thali');
  assert.equal(newDish.method, 'M1');
  assert.equal(newDish.history.at(-1).portions, oldDish.history.at(-1).portions + 40);
  assert.notEqual(newDish.median, oldDish.median);
  assert.notEqual(updated.version, record.version);
  assert.equal(Number(await batch.inputValue()), newDish.plans.balanced);
  assert.equal((await (await owner.page.request.get(endpoint)).json()).version, updated.version);
  // A saved decision for the earlier version remains in the owner's log.
  assert.ok((await (await owner.page.request.get(origin + '/api/prep/log')).json()).entries.some(e => e.version === record.version));
  assert.equal(await db.collection('prep_forecasts').countDocuments(), 1);
  // A pre-release prediction stays in history and cannot be shown as the current service.
  await db.collection('prep_forecasts').insertOne({_id:{restaurant:other.restaurant.id,date:'2024-05-17'},
    channel:'dine-in',version:'old-replay',nextService:{date:'2024-05-17',dishes:[{name:'Legacy item'}]}});
  const independent = await (await other.page.request.get(endpoint)).json();
  assert.equal(independent.demo, true);
  assert.equal(independent.saved, null);
  assert.notEqual(independent.version, record.version);
});
