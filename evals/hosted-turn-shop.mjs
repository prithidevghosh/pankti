// The provider benchmark gets a fresh database and an authenticated local API
// for each run. Nothing in this helper addresses the running Pankti website.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createApp } from '../server/app.mjs';
import { testDatabase } from '../server/test-database.mjs';
import { indiaDay } from '../shared/menu-availability.mjs';

export async function testShop() {
  const cleanup = [];
  const { name } = await testDatabase({ after: (fn) => cleanup.push(fn) });
  try {
    // Exercise the normal pause + report routes. The isolated app's STT adapter
    // consumes the hosted provider's final words once, avoiding re-transcription.
    const finals = new Map();
    const speech = async (file) => {
      const id = file.buffer.toString(),
        heard = finals.get(id);
      assert.ok(heard, 'Missing hosted STT result');
      finals.delete(id);
      return heard;
    };
    const { app, close } = await createApp({
      database: name,
      speech,
      verify: async (token) => (token === 'test-owner' ? 'test-owner' : null),
    });
    cleanup.unshift(close);
    const server = app.listen(0, '127.0.0.1');
    await new Promise((resolve) => server.once('listening', resolve));
    cleanup.unshift(() => new Promise((resolve) => server.close(resolve)));
    const base = 'http://127.0.0.1:' + server.address().port + '/api';
    async function request(path, body) {
      const form = body instanceof FormData;
      const headers = {
        authorization: 'Bearer test-owner',
        ...(!form && { 'content-type': 'application/json' }),
      };
      const r = await fetch(base + path, {
        method: body ? 'POST' : 'GET',
        headers,
        body: form ? body : JSON.stringify(body),
      });
      assert.ok(r.ok, path + ' returned ' + r.status);
      return r;
    }
    const api = async (path, body) => (await request(path, body)).json();
    await api('/workspace', { name: 'Turn timing fixture', city: 'Pune' });
    const { menu } = await api('/menu', [
      { name: 'Aloo Gobi Dry', category: 'Mains', variant: '', price: 19000 },
    ]);
    await api('/bills', { basket: [{ item: menu[0].id, quantity: 2 }], request: randomUUID() });
    await api('/inventory/entries', {
      source: 'manual',
      mode: 'count',
      version: (await api('/inventory')).version,
      request: randomUUID(),
      lines: [
        { name: 'Cauliflower', unit: 'kg', quantity: 2 },
        { name: 'Rice', unit: 'kg', quantity: 12.5 },
      ],
    });
    let previous,
      unfinished = '';
    return {
      async hear(text, language, clock) {
        const question = [unfinished, text].filter(Boolean).join(' ');
        const id = randomUUID(),
          form = new FormData();
        finals.set(id, { transcript: question, language });
        form.append('audio', new Blob([id], { type: 'audio/wav' }), 'hosted-stt.wav');
        form.append('attempt', id);
        if (previous) form.append('replyId', previous.id);
        const { decision } = await api('/overview/live/turn-input', form);
        const result = { decision, decisionAt: clock() };
        if (decision === 'waiting') {
          unfinished = question;
          return result;
        }
        if (decision !== 'ready') return result;
        unfinished = '';
        const body = {
          turnId: id,
          question,
          inputLanguage: language,
          date: indiaDay(),
          days: '1',
          previousId: previous?.id,
        };
        previous = await api('/overview/live/report', body);
        result.reply = previous.text;
        result.savedAt = clock();
        const speech = await request('/overview/' + previous.id + '/speech', { stream: true });
        assert.match(speech.headers.get('content-type'), /audio\/pcm/);
        let odd = Buffer.alloc(0),
          samples = 0;
        for await (const chunk of speech.body) {
          const bytes = Buffer.concat([odd, chunk]);
          const end = bytes.length - (bytes.length % 2);
          for (let i = 0; i < end && result.audioAt == null; i += 2) {
            if (Math.abs(bytes.readInt16LE(i)) > 130) {
              result.audioAt = clock() + Math.round((i / 2 / 24000) * 1000);
              break;
            }
          }
          samples += end / 2;
          odd = bytes.subarray(end);
        }
        assert.ok(result.audioAt != null && samples > 0, 'Expected actual answer audio');
        if (previous.changed) {
          const before = await api('/inventory');
          const replay = await api('/overview/live/report', body);
          const after = await api('/inventory');
          result.retryStable = replay.id === previous.id && before.version === after.version;
        }
        return result;
      },
      async state() {
        const stock = await api('/inventory');
        return {
          cauliflowerKg: stock.items.find((r) => r.name === 'Cauliflower')?.quantity,
          inventoryVersion: stock.version,
          soldOut: (await api('/menu/availability')).soldOutCount,
        };
      },
      close: async () => {
        for (const fn of cleanup) await fn();
      },
    };
  } catch (e) {
    for (const fn of cleanup) await fn();
    throw e;
  }
}
