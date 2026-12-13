import express from 'express';
import test from 'node:test';
import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
import { testDatabase } from '../server/test-database.mjs';
import { createApp } from '../server/app.mjs';

test('owners review automatic purchase quantities on desktop and phone', async (t) => {
  const { name, db } = await testDatabase(t);
  const { app, close } = await createApp({
    database: name,
    localPhoneOnly: true,
    whatsapp: { ready: true, stockReady: true, stockDocument: async () => "wamid.test-review" },
  });
  app.use(express.static('apps/web/dist'));
  const server = app.listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  t.after(async () => {
    await new Promise((r) => server.close(r));
    await close();
  });
  const origin = 'http://127.0.0.1:' + server.address().port;
  const browser = await chromium.launch({ channel: process.env.PANKTI_BROWSER_CHANNEL || undefined });
  t.after(() => browser.close());
  for (const width of [1280, 390]) {
    const page = await browser.newPage({ viewport: { width, height: 844 } });
    page.setDefaultTimeout(9000);
    const r = await page.request.post(origin + '/api/auth/signup', {
      data: {
        phone: '+91980000' + String(width).padStart(4, '0'),
        name: 'Owner',
        businessName: 'QA Kitchen',
        client: 'web',
      },
    });
    assert.ok(r.ok(), await r.text());
    const shop = await (await page.request.get(origin + '/api/workspace')).json();
    await db
      .collection('inventory_items')
      .insertOne({
        _id: String(width).padStart(64, '0'),
        restaurant: shop.restaurant.id,
        name: 'Onion',
        category: 'vegetable',
        englishLabel: true,
        quantity: 0,
        unit: 'kg',
        threshold: 4,
      });
    await page.goto(origin + '/#profile');
    const previews = page.locator('.wa-message-preview').filter({ hasText: 'Preview the two WhatsApp templates' });
    await previews.locator('summary').click();
    await previews.getByRole('heading', {name:'To the owner'}).waitFor();
    await previews.getByText('Approve order', {exact:true}).waitFor();
    for (const link of await previews.getByRole('link').all()) {
      const sample = await page.request.get(origin + await link.getAttribute('href'));
      assert.equal(sample.status(),200);
      assert.equal((await sample.body()).subarray(0,5).toString(),'%PDF-');
    }
    await previews.locator('summary').click();
    await page.getByRole('button', { name: 'Add supplier' }).click();
    const schedule = page.getByRole('switch', { name: /Send nightly stock reviews/ });
    assert.ok(await schedule.isDisabled());
    assert.equal(await page.getByRole('heading', { name: 'Restock supplier' }).count(), 0);
    await page.getByLabel('Supplier name').fill('Market');
    await page.getByLabel('Supplier WhatsApp number', { exact: true }).fill('9000000002');
    await page.getByLabel('My supplier accepts').check();
    await schedule.check();
    await page.getByRole('button', { name: 'Save supplier' }).click();
    await page.getByText('Supplier settings saved.').waitFor();
    await page.goto(origin + '/#inventory');
    await page.getByRole('button', { name: 'Nightly restock', exact: true }).click();
    await page.getByRole('button', { name: 'Check stock now' }).click();
    await page.getByLabel('Latest review').getByText('Awaiting owner decision').waitFor();
    const proposal = page.getByLabel('Proposed order');
    await proposal.getByText('View 1 ingredient').click();
    await proposal.getByText('4 kg').waitFor();
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
    await db.collection('restock_reports').updateOne({restaurant: shop.restaurant.id}, {
      $set: {state: 'owner_failed', failure: 'WhatsApp provider HTTP 404 (Meta 132001)'}
    });
    await page.goto(origin + '/#profile');
    await page.goto(origin + '/#inventory');
    await page.getByRole('button', {name:'Nightly restock',exact:true}).click();
    const result = page.getByLabel('Latest review');
    await result.getByText('Owner review couldn’t be sent').waitFor();
    await result.getByText('Delivery details', {exact:true}).click();
    await result.getByText(/Meta 132001/).waitFor();
    await result.getByText('Delivery details', {exact:true}).click();
    await page.getByRole('button', { name: 'Check stock now' }).click();
    await result.getByText('Awaiting owner decision').waitFor();
    await db.collection('restock_reports').updateOne({restaurant:shop.restaurant.id}, {$set:{
      state:'ordered', decision:'approve', decidedAt:new Date(), replyText:'Approve order',
      ownerDelivery:'read',vendorDelivery:'read',vendorMessage:'wamid.test-order',
      ownerContent:{text:'Review today’s shortages.'}, vendorContent:{text:'Your approved purchase order is attached.'},
    }});
    await page.reload();
    if (!await result.isVisible()) await page.getByRole('button', {name:'Nightly restock',exact:true}).click();
    await result.getByRole('heading',{name:'Supplier read the purchase order'}).waitFor();
    const tab = name => result.getByRole('tab',{name:new RegExp(name)});
    assert.equal(await tab('Purchase order').getAttribute('aria-selected'),'true');
    await tab('Owner reply').click();
    await result.getByText('Approve order',{exact:true}).waitFor();
    await tab('Owner reply').press('ArrowLeft');
    await result.getByText('Review today’s shortages.',{exact:true}).waitFor();
    await tab('Stock review').press('End');
    await result.getByRole('button',{name:'Replay'}).click();
    assert.equal(await tab('Stock review').getAttribute('aria-selected'),'true');
    await page.waitForFunction(() => document.querySelector('[role=tab][aria-selected=true]')?.textContent.includes('Owner reply'));
    await result.getByRole('button',{name:'Pause'}).click();
    await tab('Purchase order').click();
    await result.getByText('Your approved purchase order is attached.',{exact:true}).waitFor();
    const attachment = await page.request.get(origin + await result.getByRole('link',{name:'Open purchase order PDF'}).getAttribute('href'));
    assert.equal(attachment.headers()['content-type'],'application/pdf');
    await result.scrollIntoViewIfNeeded();
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
    if (process.env.PANKTI_RESTOCK_SCREENSHOTS) await result.screenshot({path:process.env.PANKTI_RESTOCK_SCREENSHOTS+'/restock-'+width+'.png'});
    await page.close();
  }
});
