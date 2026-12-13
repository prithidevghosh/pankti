import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import express from 'express';
import { chromium } from 'playwright-core';
import { createApp } from '../server/app.mjs';
import { testDatabase } from '../server/test-database.mjs';

test('issue bills, generate a CPU forecast for this shop, open the service sheet and save it', async t => {
  const { name, db } = await testDatabase(t);
  let clock = Date.parse('2026-12-13T12:00:00+05:30');
  const readServiceWeather = async () => ({status:'unknown',reason:'no_test_provider'});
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
  for (let day=1;day<=12;day++) {
    await issue(owner,'2026-12-'+String(day).padStart(2,'0')+'T12:00:00+05:30',{'Daily thali':day%7+2.25});
  }
  const target = '2026-12-20';
  const endpoint = origin + '/api/prep/next?date='+target;
  const read = async()=> (await owner.page.request.get(endpoint)).json();
  const refresh = async()=>{
    const res = await owner.page.request.post(origin+'/api/prep/refresh?date='+target);
    assert.equal(res.status(),200,await res.text());
    return res.json();
  };
  const dish = record => record.nextService.dishes.find(d=>d.name==='Daily thali');
  assert.equal((await other.page.request.get(endpoint)).status(),409);
  const first = await refresh();
  assert.equal(first.nextService.asOf,'2026-12-12');
  assert.equal(first.nextService.date,target);
  assert.equal(dish(first).method,'Chronos-2');
  assert.ok(first.nextService.dishes.every(d=>d.name==='Daily thali'));
  await issue(owner,'2026-12-13T12:00:00+05:30',{'Daily thali':20});
  await issue(other,'2026-12-13T12:00:00+05:30',{'Unrelated dish':99});
  await issue(owner,'2026-12-13T17:00:00+05:30',{'Daily thali':70},'takeaway');
  assert.equal((await read()).version,first.version);
  const intraday = await refresh();
  assert.equal(dish(intraday).pointEstimate,dish(first).pointEstimate);
  assert.ok(dish(intraday).history.every(day=>day.date<'2026-12-13'));

  // Date selection only reads the issued sheet, even after two days elapse.
  clock = Date.parse('2026-12-15T12:00:00+05:30');
  assert.equal((await read()).version,intraday.version);
  const updated = await refresh();
  assert.equal(updated.nextService.date,target);
  assert.equal(updated.nextService.asOf,'2026-12-14');
  const dec13 = record=>dish(record).history.find(h=>h.date==='2026-12-13').portions;
  assert.equal(dec13(updated),20);
  assert.notEqual(updated.version,intraday.version);
  // Hold the forecasting clock and target fixed, changing only one completed day's sales.
  await issue(owner,'2026-12-13T18:00:00+05:30',{'Daily thali':40});
  assert.equal((await read()).version,updated.version);
  await owner.page.goto(origin+'/#prep');
  const picker=owner.page.getByRole('group',{name:'Available forecast dates'}).locator('button[data-date="'+target+'"]');
  await Promise.all([owner.page.waitForResponse(r=>r.url()===endpoint),picker.click()]);
  const done=owner.page.waitForResponse(r=>r.url().includes('/api/prep/refresh?date='+target));
  await owner.page.getByRole('button',{name:'Refresh prediction'}).click();
  const film = owner.page.getByRole('region',{name:'Live forecast'});
  await film.getByRole('button',{name:'Sunday, 20 December'}).waitFor();
  assert.equal(await film.getByRole('button',{name:'Sunday, 20 December'}).getAttribute('aria-pressed'),'true');
  assert.equal(await film.getByText('Weekend',{exact:true}).count(),1);
  assert.equal(await film.getByText('Unavailable for this service',{exact:true}).count(),1);
  assert.equal(await film.locator('.leaf-grid [data-read=true]').count(),13);
  const stream=(await (await done).text()).trim().split('\n').map(JSON.parse);
  const salesEvent = stream.find(event=>event.salesDates);
  assert.equal(salesEvent.salesDates.length,salesEvent.serviceDays);
  assert.equal(salesEvent.salesDates.at(-1),'2026-12-13');
  const forecastDates = stream.find(event=>event.forecastDates).forecastDates;
  assert.equal(forecastDates.length,7);
  assert.ok(forecastDates.every(day=>day.weather===null));
  assert.ok(forecastDates.some(day=>day.date===target));
  const corrected=stream.at(-1).record;
  assert.equal(dec13(corrected),60);
  assert.notEqual(dish(corrected).pointEstimate,dish(updated).pointEstimate);
  assert.equal((await read()).version,corrected.version);
  const batch=owner.page.getByLabel('Batch portions for Daily thali',{exact:true});
  await owner.page.waitForFunction(value=>Number(document.querySelector('.portion-stepper input')?.value)===value,dish(corrected).plans.balanced);
  await batch.fill('6.25');
  await owner.page.getByRole('button',{name:'Save kitchen plan'}).click();
  await owner.page.getByText('Kitchen plan saved',{exact:true}).waitFor();
  assert.equal((await read()).saved.portions['Daily thali'],6.25);
  assert.equal(dish(await read()).pointEstimate,dish(corrected).pointEstimate);
  await film.waitFor({state:'detached'});
  assert.equal(await owner.page.getByText('Forecast activity',{exact:true}).count(),0);
  console.log('Same 20 December target. Initial, same-day, later, corrected-day dish medians:',
    [first,intraday,updated,corrected].map(r=>dish(r).pointEstimate));
});
