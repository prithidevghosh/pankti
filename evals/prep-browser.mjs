import { test } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { chromium } from 'playwright-core';
import { createApp } from '../server/app.mjs';
import { testDatabase } from '../server/test-database.mjs';

async function verifyKitchenPlan(page, origin) {
  const endpoint = origin + '/api/prep/example';
  const initial = await (await page.request.get(endpoint)).json();
  // Each viewport signs in to a different restaurant in the same database.
  assert.equal(initial.saved, null);
  const { dishes } = initial.nextService;
  assert.ok(dishes.length > 1);
  assert.ok(initial.nextService.date > initial.nextService.asOf);
  assert.ok(dishes.every(d => Number.isFinite(d.median) && !Object.hasOwn(d, 'actual')));

  await page.getByText('Customize service', { exact: true }).click();
  assert.equal(initial.scorecard, null);
  assert.equal(await page.getByText('Compare with past sales', { exact: true }).count(), 0);
  for (const [policy, label] of [['lean', 'Smaller'], ['buffered', 'Extra'], ['balanced', 'Usual']]) {
    const option = page.getByRole('button', { name: new RegExp('^' + label + ' ') });
    assert.equal(Number(await option.locator('strong').innerText()), dishes.reduce((total, d) => total + d.plans[policy], 0));
    await option.click();
    assert.equal(await option.getAttribute('aria-pressed'), 'true');
    for (const dish of dishes) {
      const input = page.getByRole('spinbutton', { name: 'Batch portions for ' + dish.name, exact: true });
      assert.equal(Number(await input.inputValue()), dish.plans[policy]);
    }
  }
  await page.getByRole('button', { name: /^Extra / }).click();
  const dish = dishes[0];
  const batch = page.getByRole('spinbutton', { name: 'Batch portions for ' + dish.name, exact: true });
  const cost = page.getByRole('spinbutton', { name: 'Cost per portion for ' + dish.name, exact: true });
  await page.getByText('Add a service note', { exact: true }).click();
  await page.getByLabel('Event name', { exact: true }).fill('Local festival menu');
  const excluded = dishes.at(-1).name;
  const menuToggle = page.locator('.service-dishes').getByRole('button', { name: excluded, exact: true });
  await menuToggle.click();
  assert.equal(await menuToggle.getAttribute('aria-pressed'), 'false');
  await batch.fill('11');
  await page.getByText('Ingredient costs', { exact: true }).click();
  await cost.fill('18.25');
  // Only the priced dish contributes to the ingredient budget.
  await page.getByText('₹200.75', { exact: true }).waitFor();
  const savedResponse = page.waitForResponse(r => r.url() === endpoint && r.request().method() === 'PUT');
  await page.getByRole('button', { name: 'Save changes', exact: true }).click();
  const response = await savedResponse;
  assert.ok(response.ok(), await response.text());
  const { saved } = await response.json();
  assert.equal(saved.policy, 'buffered');
  assert.equal(saved.portions[dish.name], 11);
  assert.equal(saved.costs[dish.name], 1825);
  assert.deepEqual(saved.service, { event: 'Local festival menu', excluded: [excluded] });
  assert.equal(saved.portions[excluded], 0);
  await page.getByText('Kitchen plan saved', { exact: true }).waitFor();

  const printInvoked = page.evaluate(() => new Promise(resolve => { window.print = () => resolve(true); }));
  await page.getByRole('button', { name: 'Print kitchen sheet' }).click();
  assert.equal(await printInvoked, true);
  await page.emulateMedia({ media: 'print' });
  assert.ok(await batch.isVisible());
  assert.ok(await page.getByRole('heading', { name: 'Kitchen prep sheet' }).isVisible());
  assert.ok(await page.locator('.sidebar').isHidden());
  assert.ok(await page.locator('.prep-next .prep-actions').isHidden());
  await page.emulateMedia({ media: 'screen' });
  await page.reload();
  await page.getByRole('button',{name:'Open Jalgaon sample plan'}).click();
  await batch.waitFor();
  assert.equal(await batch.inputValue(), '11');
  await page.getByText('Ingredient costs', { exact: true }).click();
  assert.equal(Number(await cost.inputValue()), 18.25);
  await page.getByText('Customize service', { exact: true }).click();
  assert.equal(await menuToggle.getAttribute('aria-pressed'), 'false');
  assert.equal(await page.getByRole('button', { name: /^Extra / }).getAttribute('aria-pressed'), 'false');
  if (process.env.PANKTI_PREP_PREVIEW_DIR) {
    await page.locator('.service-setup').screenshot({ path: process.env.PANKTI_PREP_PREVIEW_DIR + '/service-' + page.viewportSize().width + '.png' });
  }
  await page.getByRole('button', { name: /^Extra / }).click();
  assert.equal(Number(await batch.inputValue()), dish.plans.buffered);
  await menuToggle.click();
  assert.equal(await menuToggle.getAttribute('aria-pressed'), 'true');
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));

  // A rejected write must not replace the earlier owner's valid plan.
  const data = { date: initial.nextService.date, version: initial.version, policy: saved.policy,
    costs: saved.costs, portions: saved.portions, service: saved.service };
  const invalid = await page.request.put(endpoint, { data: { ...data, portions: {} } });
  assert.equal(invalid.status(), 400);
  const stale = await page.request.put(endpoint, { data: { ...data, date: initial.nextService.asOf } });
  assert.equal(stale.status(), 409);
  const after = await (await page.request.get(endpoint)).json();
  assert.deepEqual(after.saved, saved);

  await page.getByRole('button', { name: 'Kitchen log', exact: true }).click();
  await page.getByRole('heading', { name: 'Kitchen log' }).waitFor();
  const log = page.locator('.prep-log');
  for (const row of dishes) {
    await log.getByLabel('Prepared portions for ' + row.name, { exact: true }).fill(String(saved.portions[row.name]));
    await log.getByLabel('Discarded portions for ' + row.name, { exact: true }).fill(row.name === dish.name ? '2' : '0');
  }
  await log.getByText('₹36.50', { exact: true }).waitFor();
  await log.getByRole('button', { name: 'Save kitchen outcome' }).click();
  await log.getByText('Kitchen outcome saved', { exact: true }).waitFor();
  const archive = await (await page.request.get(origin + '/api/prep/log')).json();
  assert.equal(archive.entries.length, 1);
  assert.equal(archive.entries[0].outcome.discarded[dish.name], 2);
  const invalidLog = await page.request.put(origin + '/api/prep/log', { data: {
    date: data.date, version: data.version, prepared: saved.portions, discarded: { ...saved.portions, [dish.name]: 99 },
  } });
  assert.equal(invalidLog.status(), 400);
  assert.equal((await page.request.put(endpoint, { data })).status(), 409);
  await page.getByRole('button', { name: 'Prep plan', exact: true }).click();
  await page.getByRole('button',{name:'Open Jalgaon sample plan'}).click();
  await batch.waitFor();
  assert.ok(await batch.isDisabled());
}

test('desktop and mobile owners plan the next service and replay held-out kitchen decisions', async t => {
  const { name } = await testDatabase(t);
  const { app, close } = await createApp({ database: name, localPhoneOnly: true });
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
  for (const width of [1280, 390]) {
    const page = await browser.newPage({ viewport: { width, height: 844 } });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const signup = await page.request.post(origin + '/api/auth/signup', {
      data: { phone: '+91900000' + String(width).padStart(4, '0'), name: 'Tester', businessName: 'Prep QA', client: 'web' },
    });
    assert.ok(signup.ok(), await signup.text());
    await page.goto(origin);
    const link = page.locator('a[href="#prep"]:visible').last();
    await link.click();
    assert.equal((await page.request.get(origin+'/api/prep/next')).status(),409);
    await page.getByRole('button',{name:'Open Jalgaon sample plan'}).click();
    await verifyKitchenPlan(page, origin);
    await page.getByRole('button', { name:'Prep plan',exact:true }).click();
    const beyond = '2027-03-01';
    const week = page.getByRole('group', {name:'Available forecast dates'});
    const dates = week.getByRole('button');
    assert.equal(await dates.count(),7);
    assert.equal(await dates.first().getAttribute('aria-pressed'),'true');
    const future = await dates.last().getAttribute('data-date');
    if (process.env.PANKTI_PREP_PREVIEW_DIR) {
      await page.locator('.forecast-week').screenshot({path:process.env.PANKTI_PREP_PREVIEW_DIR+'/week-'+width+'.png'});
    }
    assert.equal((await page.request.get(origin+'/api/prep/example?date='+beyond)).status(),422);
    await Promise.all([page.waitForResponse(r=>r.url().includes('/prep/example?date='+future)),dates.last().press('Enter')]);
    await week.locator('button[aria-pressed=true][data-date="' + future + '"]').waitFor();
    assert.ok(await dates.last().evaluate(button=>button===document.activeElement));
    const futureURL = origin + '/api/prep/example?date=' + future;
    const planning = await (await page.request.get(futureURL)).json();
    assert.equal(planning.saved,null);
    assert.equal(planning.nextService.date,future);
    const total = planning.nextService.dishes.reduce((n,d)=>n+d.plans.balanced,0);
    assert.equal(Number(await page.locator('.cook-total strong').innerText()),total);
    await page.getByRole('button',{name:'Next dishes'}).click();
    await page.locator('.prep-page-nav span').filter({hasText:'2 /'}).waitFor();
    await page.getByRole('button',{name:'Previous dishes'}).click();
    await page.getByRole('button',{name:'Save kitchen plan'}).click();
    await page.getByText('Kitchen plan saved',{exact:true}).first().waitFor();
    assert.equal((await (await page.request.get(futureURL)).json()).saved.policy,'balanced');
    assert.ok((await (await page.request.get(origin+'/api/prep/example')).json()).locked);

    await page.getByRole('button', { name: 'Past example', exact: true }).click();
    const form = page.locator('.prep-page');
    await form.getByText('Your original prep plan', { exact: true }).waitFor();
    let excluded;
    if (width === 390) {
      await form.getByText('Service changes (optional)', { exact: true }).click();
      await form.getByLabel('Event name').fill('Local festival menu');
      const checkbox = form.getByRole('checkbox').last();
      excluded = (await checkbox.locator('..').innerText()).trim();
      await checkbox.check();
    }
    const inputs = await form.getByRole('spinbutton', { name: /^Original portions for/, disabled: false }).all();
    assert.ok(inputs.length >= 2);
    for (const input of inputs) await input.fill('12');
    await form.getByRole('button', { name: 'Save original plan' }).click();
    const revisions = form.getByRole('spinbutton', { name: /^Revised portions for/ });
    await revisions.first().waitFor();
    const name = (await revisions.first().getAttribute('aria-label')).slice('Revised portions for '.length);
    await revisions.first().fill('3');
    await form.getByRole('button', { name: 'Save revised plan' }).click();
    await form.getByRole('button', { name: 'Reveal actual sales' }).click();
    await form.getByRole('heading', { name: 'Prep compared with sales' }).waitFor();
    const record = await (await page.request.get(origin + '/api/prep')).json();
    assert.equal(record.plan.revised[name], 3);
    if (excluded) {
      assert.deepEqual(record.plan.service, { event: 'Local festival menu', excluded: [excluded] });
      assert.equal(record.plan.revised[excluded], 0);
    }
    const observed = record.dishes.filter(dish => Number.isFinite(dish.actual) && dish.name !== excluded);
    assert.ok(observed.length);
    const expected = ['original', 'revised'].map(stage => {
      let excess = 0, short = 0;
      for (const dish of observed) {
        const difference = record.plan[stage][dish.name] - dish.actual;
        excess += Math.max(0, difference);
        short += Math.max(0, -difference);
      }
      return [excess, short].map(String);
    });
    for (const [index, row] of (await form.locator('.prep-results tbody tr').all()).entries())
      assert.deepEqual(await row.locator('td').allTextContents(), expected[index]);
    await form.getByText('Estimate ingredient cost', { exact: true }).click();
    await form.getByLabel('Ingredient cost for ' + name, { exact: true }).fill('20');
    const actual = observed.find(dish => dish.name === name).actual;
    const saving = 20 * (Math.max(0, 12 - actual) - Math.max(0, 3 - actual));
    const money = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' });
    await form.getByText(money.format(saving), { exact: true }).waitFor();
    await page.reload();
    await page.getByRole('button',{name:'Open Jalgaon sample plan'}).click();
    await page.getByRole('button', { name: 'Past example', exact: true }).click();
    await form.getByRole('heading', { name: 'Recorded sales' }).waitFor();
    await form.getByText(/Forecast accuracy across/).click();
    assert.ok(await form.getByText('Correct bestseller', { exact: true }).isVisible());
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
    await form.getByLabel('Service date').selectOption(record.dates[1]);
    await form.getByRole('heading', { name: 'Your original prep plan' }).waitFor();
    assert.deepEqual(errors, []);
    await page.close();
  }
});
