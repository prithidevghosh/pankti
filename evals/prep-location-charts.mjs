import { test } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { chromium } from 'playwright-core';
import { createApp } from '../server/app.mjs';
import { testDatabase } from '../server/test-database.mjs';

test('owner confirms a device location, corrects it in Profile and changes a kitchen batch from the demand chart', async t => {
  const { name } = await testDatabase(t);
  const { app, close } = await createApp({ database: name, localPhoneOnly: true });
  app.use(express.static('apps/web/dist'));
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  t.after(async () => { await new Promise(resolve => server.close(resolve)); await close(); });
  const origin = 'http://127.0.0.1:' + server.address().port;
  const browser = await chromium.launch({ channel: process.env.PANKTI_BROWSER_CHANNEL || undefined });
  t.after(() => browser.close());
  const context = await browser.newContext({ geolocation: { latitude: 21.01, longitude: 75.56 }, permissions: ['geolocation'] });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', err => errors.push(err.message));
  await page.goto(origin);
  await page.getByRole('button', { name: 'Create an account' }).click();
  await page.getByLabel('Your name').fill('QA');
  await page.getByLabel('Business name').fill('Location QA');
  await page.getByLabel('Mobile number').fill('9876543210');
  await page.getByRole('button', { name: 'Use my current location' }).click();
  await page.getByLabel('State or union territory').selectOption('Maharashtra');
  await page.getByRole('button', { name: 'Confirm shop location' }).click();
  await page.getByRole('button', { name: 'Create account', exact: true }).click();
  await page.getByRole('heading', { name: 'Overview', exact: true }).waitFor();
  const kitchen = async () => (await (await page.request.get(origin + '/api/workspace')).json()).restaurant;
  assert.deepEqual((await kitchen()).location, { latitude: 21.01, longitude: 75.56, region: 'Maharashtra' });

  await page.goto(origin + '/#profile');
  await page.getByRole('button', { name: 'Edit details' }).click();
  await page.getByRole('button', { name: 'Edit coordinates' }).click();
  await page.getByLabel('Latitude', { exact: true }).fill('22.57');
  await page.getByLabel('Longitude', { exact: true }).fill('88.36');
  await page.getByLabel('State or union territory').selectOption('West Bengal');
  await page.getByRole('button', { name: 'Confirm shop location' }).click();
  await page.getByLabel('Use the full day for weather').uncheck();
  await page.getByLabel('Opening hour (IST)').fill('12');
  await page.getByLabel('Closing hour (IST)').fill('21');
  await page.getByRole('button', { name: 'Save changes' }).click();
  await page.getByText('Profile saved.').waitFor();
  await page.reload();
  await page.getByText(/West Bengal \(22.57, 88.36\)/).waitFor();
  assert.deepEqual((await kitchen()).serviceHours, { start: 12, end: 21 });
  assert.deepEqual((await kitchen()).location, { latitude: 22.57, longitude: 88.36, region: 'West Bengal' });

  await page.goto(origin + '/#orders');
  assert.equal(await page.getByLabel('Order service').inputValue(), 'dine-in');
  await page.getByLabel('Order service').selectOption('takeaway');
  assert.equal(await page.getByLabel('Order service').inputValue(), 'takeaway');

  await page.goto(origin + '/#prep');
  const panel = page.getByRole('region', { name: 'Interactive dine-in demand forecast' });
  await panel.waitFor();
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
  for (const width of [360, 390, 1280]) {
    await page.setViewportSize({ width, height: 850 });
    const cover = await page.locator('.ticket-cover').boundingBox();
    const sheet = await panel.boundingBox();
    assert.ok(width >= 1280 ? cover.x >= sheet.x + sheet.width : cover.y < sheet.y);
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
    }
  }
  // Record the device speech boundary so CI can verify the plan without an audio device.
  await page.addInitScript(() => {
    window.spoken = [];
    Object.defineProperty(window, 'speechSynthesis', { value: {
      speak(speech) { window.spoken.push(speech); },
      cancel() { window.cancelled = true; },
    }});
  });
  await page.reload();
  await page.getByRole('button', { name: 'Hear plan' }).click();
  await page.evaluate(() => {
    for (let i = 0; i < window.spoken.length; i++) window.spoken[i].onend();
  });
  const spoken = await page.evaluate(() => window.spoken.map(speech => speech.text));
  assert.match(spoken[0], /Jalgaon sample/);
  assert.ok(spoken.some(text => text.includes(dish) && text.includes('5.25 portions')));
  await page.getByLabel('Spoken language').selectOption('hi-IN');
  await page.getByRole('button', { name: 'Hear plan' }).click();
  assert.equal(await page.evaluate(() => window.spoken.at(-1).lang), 'hi-IN');
  await page.getByRole('button', { name: 'Stop', exact: true }).click();
  assert.ok(await page.evaluate(() => window.cancelled));
  assert.deepEqual(errors, []);
});
