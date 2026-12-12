import { test } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { chromium } from 'playwright-core';
import { createApp } from '../server/app.mjs';
import { testDatabase } from '../server/test-database.mjs';

test('owner confirms a device location, corrects it in Profile and changes a kitchen batch from the demand chart', async t => {
  const { name } = await testDatabase(t);
  let weatherCalls = 0;
  const { app, close } = await createApp({ database: name, localPhoneOnly: true,
    forecastOptions: { now: () => Date.parse('2026-12-12T12:00:00+05:30') },
    readServiceWeather: async ({ location, serviceHours }) => {
      assert.deepEqual(location, { latitude: 22.57, longitude: 88.36, region: 'West Bengal' });
      assert.deepEqual(serviceHours, { start: 12, end: 21 });
      weatherCalls++;
      return { status: 'available', rainMm: 3, rainProbability: .75, temperatureC: 27 };
    },
  });
  app.use(express.static('apps/web/dist'));
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  t.after(async () => { await new Promise(resolve => server.close(resolve)); await close(); });
  const origin = 'http://127.0.0.1:' + server.address().port;
  const browser = await chromium.launch({ channel: process.env.PANKTI_BROWSER_CHANNEL || undefined });
  t.after(() => browser.close());
  const bengaluruPin = { latitude: 12.92476, longitude: 77.61568 };
  const context = await browser.newContext({ geolocation: bengaluruPin, permissions: ['geolocation'] });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', err => errors.push(err.message));
  await page.goto(origin);
  await page.getByRole('button', { name: 'Create an account' }).click();
  await page.getByLabel('Your name').fill('QA');
  await page.getByLabel('Business name').fill('Location QA');
  await page.getByLabel('Mobile number').fill('9876543210');
  await page.getByRole('button', { name: 'Use my current location' }).click();
  const pin = page.getByRole('group', { name: 'Shop location' });
  await pin.getByText('Karnataka', { exact: true }).waitFor();
  assert.equal(await pin.getByRole('combobox').count(), 0);
  assert.equal(await pin.getByRole('spinbutton').count(), 0);
  assert.ok((await pin.getByRole('link', { name: 'View shop pin on map' }).getAttribute('href')).includes('12.92476'));
  if (process.env.PANKTI_PREP_PREVIEW_DIR) {
    for (const width of [1280, 390]) {
      await page.setViewportSize({ width, height: 850 });
      await pin.screenshot({ path: process.env.PANKTI_PREP_PREVIEW_DIR + '/shop-location-' + width + '.png' });
    }
    await page.setViewportSize({ width: 1280, height: 850 });
  }
  await page.getByRole('button', { name: 'Create account', exact: true }).click();
  await page.getByRole('heading', { name: 'Overview', exact: true }).waitFor();
  const kitchen = async () => (await (await page.request.get(origin + '/api/workspace')).json()).restaurant;
  assert.deepEqual((await kitchen()).location, { ...bengaluruPin, region: 'Karnataka' });

  await page.goto(origin + '/#profile');
  await page.getByRole('button', { name: 'Edit details' }).click();
  await page.getByRole('button', { name: 'Change pin' }).click();
  await page.getByLabel('Latitude', { exact: true }).fill('0');
  await page.getByLabel('Longitude', { exact: true }).fill('0');
  await page.getByRole('button', { name: 'Use this pin' }).click();
  await pin.getByText(/match this pin/).waitFor();
  assert.ok(await page.getByRole('button', { name: 'Save changes' }).isDisabled());
  await page.getByLabel('Latitude', { exact: true }).fill('22.57');
  await page.getByLabel('Longitude', { exact: true }).fill('88.36');
  await page.getByRole('button', { name: 'Use this pin' }).click();
  await pin.getByText('West Bengal', { exact: true }).waitFor();
  await page.getByLabel('Use the full day for weather').uncheck();
  await page.getByLabel('Opening hour (IST)').fill('12');
  await page.getByLabel('Closing hour (IST)').fill('21');
  await page.getByRole('button', { name: 'Save changes' }).click();
  await page.getByText('Profile saved.').waitFor();
  await page.reload();
  await page.getByRole('region', { name: 'Shop location' }).getByText('West Bengal', { exact: true }).waitFor();
  const weatherCredits = page.locator('a[href*="openweathermap.org"], a[href*="opendatacommons.org"], img[alt="OpenWeather"]');
  assert.equal(await weatherCredits.count(), 0);
  assert.deepEqual((await kitchen()).serviceHours, { start: 12, end: 21 });
  assert.deepEqual((await kitchen()).location, { latitude: 22.57, longitude: 88.36, region: 'West Bengal' });

  await page.goto(origin + '/#orders');
  assert.equal(await page.getByLabel('Order service').inputValue(), 'dine-in');
  await page.getByLabel('Order service').selectOption('takeaway');
  assert.equal(await page.getByLabel('Order service').inputValue(), 'takeaway');

  await page.goto(origin + '/#prep');
  const panel = page.getByRole('region', { name: 'Interactive dine-in demand forecast' });
  await panel.waitFor();
  const weatherPanel = page.getByRole('region', { name: 'Tomorrow’s shop weather' });
  await weatherPanel.getByText('27°C', { exact: true }).waitFor();
  await weatherPanel.getByText(/75% peak rain chance/).waitFor();
  await weatherPanel.getByText('Fewer walk-ins possible').waitFor();
  assert.ok(await weatherPanel.getByRole('link', { name: 'Outlet holiday calendar' }).isVisible());
  assert.equal(await weatherCredits.count(), 0);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await weatherPanel.scrollIntoViewIfNeeded();
  await page.waitForFunction(() => {
    const drop = document.querySelector('.weather-postcard[data-visible=true] .weather-air i');
    return drop && getComputedStyle(drop).animationName === 'weather-rain';
  });
  await weatherPanel.getByText(/75% peak rain chance/).click();
  await weatherPanel.getByText(/3 mm of rain forecast/).waitFor();
  await weatherPanel.getByText(/75% peak rain chance/).click();
  const getRecord = async () => (await page.request.get(origin + '/api/prep/next')).json();
  const committed = await getRecord();
  const refresh = page.getByRole('button', { name: 'Refresh prediction' });
  const failed = page.waitForResponse(r => r.url().endsWith('/api/prep/refresh'));
  await refresh.click();
  assert.equal((await failed).status(), 422);
  await page.getByRole('alert').filter({hasText: /at least seven recorded service days/}).waitFor();
  assert.deepEqual(await getRecord(), committed);
  assert.equal(weatherCalls, 1);
  const rows = panel.getByRole('button', { name: /Inspect forecast for/ });
  assert.ok(await rows.count() >= 2);
  const row = rows.nth(1);
  await row.click();
  const dish = (await row.getAttribute('aria-label')).slice('Inspect forecast for '.length);
  assert.equal(await row.getAttribute('aria-expanded'), 'true');
  const history = panel.locator('.cook-history:visible');
  await history.getByRole('button').first().click();
  assert.equal(await history.getByRole('button').first().getAttribute('aria-pressed'), 'true');
  const input = page.getByRole('spinbutton', { name: 'Batch portions for ' + dish, exact: true });
  const ticketTotal = page.locator('.cook-total strong');
  const oldTotal = Number(await ticketTotal.innerText());
  const oldBatch = Number(await input.inputValue());
  await input.fill('5.25');
  assert.equal(Number(await ticketTotal.innerText()), oldTotal - oldBatch + 5.25);
  await panel.getByRole('button', { name: 'Add one portion of ' + dish, exact: true }).press('Enter');
  assert.equal(Number(await input.inputValue()), 6.25);
  await panel.getByRole('button', { name: 'Remove one portion of ' + dish, exact: true }).click();
  assert.equal(Number(await input.inputValue()), 5.25);
  await page.getByRole('button', { name: 'Save kitchen plan' }).click();
  await page.getByText('Kitchen plan saved', { exact: true }).waitFor();
  await page.reload();
  assert.equal(Number(await input.inputValue()), 5.25);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  for (const width of [360, 390, 768, 1280, 1619]) {
    await page.setViewportSize({ width, height: 850 });
    assert.equal(await weatherPanel.locator('.weather-air i').first().evaluate(el => getComputedStyle(el).animationName), 'none');
    if (process.env.PANKTI_PREP_PREVIEW_DIR)
      await weatherPanel.screenshot({ path: process.env.PANKTI_PREP_PREVIEW_DIR + '/weather-' + width + '.png' });
    const cover = await page.locator('.ticket-cover').boundingBox();
    const sheet = await panel.boundingBox();
    assert.ok(cover.y + cover.height <= sheet.y);
    const weatherBounds = await weatherPanel.boundingBox();
    assert.ok(weatherBounds.y >= sheet.y + sheet.height && weatherBounds.y - sheet.y - sheet.height <= 24);
    const settings = await page.locator('.service-setup').boundingBox();
    assert.ok(settings.y >= weatherBounds.y + weatherBounds.height && settings.y - weatherBounds.y - weatherBounds.height <= 24);
    await page.locator('.dish-poster').last().click();
    const last = rows.last();
    assert.equal(await last.getAttribute('aria-expanded'), 'true');
    assert.ok(await last.evaluate(el => el === document.activeElement));
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
    await last.click();
    const output = process.env.PANKTI_PREP_PREVIEW_DIR;
    if (output) {
      await page.evaluate(() => { window.scrollTo(0, 0); document.querySelector('.ledger').scrollTop = 0; });
      await page.screenshot({ path: output + '/prep-' + width + '.png', animations: 'disabled' });
      await page.locator('.prep-next').screenshot({ path: output + '/whole-plan-' + width + '.png', animations: 'disabled' });
    }
  }
  assert.equal(await page.getByRole('button', { name: 'Hear plan' }).count(), 0);
  assert.equal(await page.getByLabel('Spoken language').count(), 0);
  const add = panel.getByRole('button', { name: 'Add one portion of ' + dish, exact: true });
  await add.scrollIntoViewIfNeeded();
  await add.hover();
  await page.mouse.down();
  await page.waitForFunction(label => Number(document.querySelector('input[aria-label="' + label + '"]').value) >= 7.25, 'Batch portions for ' + dish);
  await page.mouse.up();
  const afterHold = await input.inputValue();
  await page.waitForTimeout(400);
  assert.equal(await input.inputValue(), afterHold);
  await panel.getByRole('button', { name: 'Undo adjustment to ' + dish }).click();
  assert.equal(await input.inputValue(), '5.25');
  await page.getByText('Kitchen plan saved', { exact: true }).waitFor();
  let weather = { status: 'unknown', reason: 'provider_http_401' };
  await page.route('**/api/prep/weather', route => route.fulfill({ json: { weather } }));
  await page.reload();
  await weatherPanel.getByText(/hasn’t accepted the API key/).waitFor();
  weather = { status: 'available', temperatureC: 21.42, rainProbability: 0, rainMm: 0 };
  await weatherPanel.getByRole('button', { name: 'Check again' }).click();
  await weatherPanel.getByText('More walk-ins possible').waitFor();
  await weatherPanel.getByText('21°C', { exact: true }).waitFor();
  if (process.env.PANKTI_PREP_PREVIEW_DIR)
    await weatherPanel.screenshot({ path: process.env.PANKTI_PREP_PREVIEW_DIR + '/weather-mild.png' });
  for (const [temperatureC, rainProbability, condition, direction] of [
    [30, .05, 'Mostly dry', 'Usual walk-ins expected'],
    [22, .4, 'Showers possible', 'Usual walk-ins expected'],
    [37, .05, 'Hot outside', 'Fewer walk-ins possible'],
    [9, .05, 'Cold outside', 'Fewer walk-ins possible'],
  ]) {
    weather = { status: 'available', temperatureC, rainProbability, rainMm: 0 };
    await page.reload();
    await weatherPanel.getByText(condition).waitFor();
    await weatherPanel.getByText(direction).waitFor();
  }
  assert.deepEqual(errors, []);
});
