import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import express from 'express';
import { readFile } from 'node:fs/promises';
import { interpret, transcribe } from '../server/providers.mjs';
import { chromium } from 'playwright-core';
import { testDatabase } from '../server/test-database.mjs';
import { createApp } from '../server/app.mjs';

test('owner adds staff, receives a WhatsApp stock update, sees the receipt and removes access', async (t) => {
  const { name } = await testDatabase(t);
  const fixture = process.env.PANKTI_WHATSAPP_TEST_AUDIO;
  const buffer = fixture ? await readFile(fixture) : null;
  const replies = [];
  const whatsapp = {
    ready: true,
    phoneId: '1234',
    verifyToken: 'verify',
    secret: 'secret',
    audio: async () =>
      buffer
        ? { buffer, size: buffer.length, originalname: 'staff.ogg', mimetype: 'audio/ogg' }
        : { size: 1 },
    reply: async (...args) => {
      replies.push(args);
      return 'wamid.receipt';
    },
  };
  const { app, close } = await createApp({
    database: name,
    localPhoneOnly: true,
    staffWorker: true,
    whatsapp,
    speech: buffer ? transcribe : async () => 'Received five kilograms of rice',
    understand: buffer
      ? interpret
      : async (kind, msg, context) =>
          kind === 'inventoryLabels'
            ? { labels: context.labels.map((l) => ({ ...l, category: 'grain' })) }
            : kind === 'staffIntent'
              ? {
                  action: 'inventory',
                  mode: 'receive',
                  amount: null,
                  method: null,
                  itemized: false,
                }
              : { mode: 'receive', lines: [{ name: 'Rice', quantity: 5, unit: 'kg' }] },
  });
  app.use(express.static('apps/web/dist'));
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  t.after(async () => {
    await new Promise((r) => server.close(r));
    await close();
  });
  const origin = 'http://127.0.0.1:' + server.address().port;
  const browser = await chromium.launch({
    channel: process.env.PANKTI_BROWSER_CHANNEL || undefined,
  });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  const signup = await page.request.post(origin + '/api/auth/signup', {
    data: { phone: '+919000006711', name: 'Owner', businessName: 'Staff QA', client: 'web' },
  });
  assert.ok(signup.ok(), await signup.text());
  await page.goto(origin + '/#profile');
  await page.getByRole('button', { name: 'Add staff', exact:true }).click();
  await page.getByLabel('Staff name').fill('Asha');
  await page.getByLabel('WhatsApp number').fill('9000002222');
  await page.getByRole('button', { name: 'Save staff member' }).click();
  await page.getByRole('button', { name: 'Remove Asha' }).waitFor();
  const payload = JSON.stringify({
    object: 'whatsapp_business_account',
    entry: [
      {
        changes: [
          {
            field: 'messages',
            value: {
              metadata: { phone_number_id: '1234' },
              messages: [
                {
                  from: '919000002222',
                  id: 'wamid.browser',
                  timestamp: String(Math.floor(Date.now() / 1000)),
                  type: 'audio',
                  audio: { id: '123' },
                },
              ],
            },
          },
        ],
      },
    ],
  });
  const ack = await page.request.post(origin + '/api/whatsapp/webhook', {
    data: payload,
    headers: {
      'content-type': 'application/json',
      'x-hub-signature-256':
        'sha256=' + createHmac('sha256', whatsapp.secret).update(payload).digest('hex'),
    },
  });
  assert.equal(ack.status(), 200);
  await page.getByText(/Received 5 (?:kg|kilograms?) (?:of )?rice/i).waitFor({ timeout: 60000 });
  assert.equal(replies.length, 2);
  assert.match(replies[0][2], /Got your voice note/i);
  assert.match(replies[1][2], /Received 5 (?:kg|kilograms?) (?:of )?rice/i);
  await page.goto(origin + '/#inventory');
  await page.locator('.inv-item-head').getByText('5 kg', { exact: true }).waitFor();
  await page.goto(origin + '/#profile');
  const remove = page.getByRole('button', { name: 'Remove Asha' });
  await remove.click();
  await remove.waitFor({ state: 'detached' });
});
