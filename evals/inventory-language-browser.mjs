import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import express from 'express';
import { chromium } from 'playwright-core';
import { createApp } from '../server/app.mjs';
import { testDatabase } from '../server/test-database.mjs';
import { interpret, transcribe } from '../server/providers.mjs';

test('Hindi on-hand recordings replace the balance under one English ingredient', async (t) => {
  const { name } = await testDatabase(t);
  const fixture = process.env.PANKTI_HINDI_AUDIO_DIR;
  const samples = ['फूलगोभी दो किलो है', 'फूलगोभी अभी सौ ग्राम बचा है'];
  let current = 0;
  const { app, close } = await createApp({
    database: name,
    localPhoneOnly: true,
    drawIngredient: null,
    speech: fixture ? transcribe : async () => samples[current],
    understand: fixture
      ? interpret
      : async (kind, _, ctx) =>
          kind === 'inventoryLabels'
            ? { labels: ctx.labels.map((l) => ({ ...l, category: 'produce' })) }
            : {
                mode: 'count',
                lines: [
                  { name: 'Cauliflower', quantity: current ? 100 : 2, unit: current ? 'g' : 'kg' },
                ],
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
  const page = await browser.newPage({ permissions: ['microphone'] });
  const signup = await page.request.post(origin + '/api/auth/signup', {
    data: { phone: '+919000006719', name: 'Owner', businessName: 'Test kitchen', client: 'web' },
  });
  assert.ok(signup.ok(), await signup.text());
  await page.route('**/api/inventory/voice', async (route) => {
    const file = fixture
      ? await readFile(fixture + '/' + ['initial', 'recount'][current] + '.ogg')
      : Buffer.from('audio fixture');
    const r = await page.request.post(origin + '/api/inventory/voice', {
      multipart: {
        mode: 'receive',
        audio: { name: 'speech.ogg', mimeType: 'audio/ogg', buffer: file },
      },
    });
    await route.fulfill({ response: r });
  });
  await page.goto(origin + '/#inventory');
  for (const [i, quantity] of ['2 kg', '100 g'].entries()) {
    current = i;
    await page.getByRole('button', { name: 'Update stock', exact: true }).click();
    const editor = page.getByRole('dialog');
    await editor.getByRole('button', { name: 'Speak ingredients' }).click();
    await page.waitForTimeout(500);
    await editor.getByRole('button', { name: 'Finish recording' }).click();
    await editor
      .locator('button[aria-pressed="true"]')
      .filter({ hasText: 'Counted' })
      .waitFor({ timeout: 60000 });
    assert.equal(
      (await editor.getByLabel('Ingredient', { exact: true }).inputValue()).toLowerCase(),
      'cauliflower',
    );
    await editor.getByRole('button', { name: 'Save stock change' }).click();
    await page.locator('.inv-item-head').getByText(quantity, { exact: true }).waitFor();
  }
  const snap = await (await page.request.get(origin + '/api/inventory')).json();
  assert.equal(snap.items.length, 1);
  assert.equal(snap.items[0].unit, 'kg');
  assert.equal(snap.items[0].quantity, 0.1);
  assert.deepEqual(
    snap.activity.map((e) => e.mode),
    ['count', 'count'],
  );
});
