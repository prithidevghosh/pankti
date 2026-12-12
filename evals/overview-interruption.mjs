// Browser audio regression. The fake microphone hears an attenuated copy of the
// greeting from a simulated loudspeaker, plus an independent near-end speaker.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import express from 'express';
import { chromium } from 'playwright-core';
import { createApp } from '../server/app.mjs';
import { testDatabase } from '../server/test-database.mjs';

const fixture = await readFile(process.argv[2]);
const cleanup = [];
const { name } = await testDatabase({ after: (f) => cleanup.push(f) });
const { app, close } = await createApp({ database: name, localPhoneOnly: true });
app.use(express.static('apps/web/dist'));
const server = app.listen(0, '127.0.0.1');
await new Promise((r) => server.once('listening', r));
const origin = 'http://127.0.0.1:' + server.address().port;
const browser = await chromium.launch({
  channel: 'chrome',
  args: ['--autoplay-policy=no-user-gesture-required'],
});
try {
  const page = await browser.newPage();
  await page.addInitScript(() => {
    let mic, sink;
    navigator.mediaDevices.getUserMedia = async () => {
      mic = new AudioContext();
      sink = mic.createMediaStreamDestination();
      const zero = mic.createConstantSource();
      zero.offset.value = 0;
      zero.connect(sink);
      zero.start();
      await mic.resume();
      window.testTrack = sink.stream.getAudioTracks()[0];
      return sink.stream;
    };
    window.stoppedPlayback = 0;
    const stop = AudioBufferSourceNode.prototype.stop;
    AudioBufferSourceNode.prototype.stop = function (...args) {
      if (this.context !== mic) window.stoppedPlayback++;
      return stop.apply(this, args);
    };
    const start = AudioBufferSourceNode.prototype.start;
    AudioBufferSourceNode.prototype.start = function (...args) {
      if (mic && this.context !== mic && window.room === 'echo') {
        const sound = mic.createBufferSource(),
          gain = mic.createGain();
        sound.buffer = this.buffer;
        gain.gain.value = 0.28;
        sound.connect(gain).connect(sink);
        start.call(sound, mic.currentTime + 0.085);
      }
      return start.apply(this, args);
    };
    window.roomSound = (duration) => {
      const osc = mic.createOscillator(),
        gain = mic.createGain();
      osc.frequency.value = 310;
      gain.gain.value = 0.12;
      osc.connect(gain).connect(sink);
      osc.start();
      osc.stop(mic.currentTime + duration);
    };
  });
  const state = (phase) => page.locator('.conversation-panel[data-phase="' + phase + '"]');
  const start = () => page.getByRole('button', { name: 'Start conversation' }).click();
  const end = () => page.getByRole('button', { name: 'End conversation' }).click();
  const signup = await page.request.post(origin + '/api/auth/signup', {
    data: { phone: '+919000004321', name: 'QA', businessName: 'Counter', client: 'web' },
  });
  assert.ok(signup.ok());
  let reports = 0,
    previousId;
  await page.route('**/overview/live', (route) => route.fulfill({ json: { ready: true } }));
  await page.route('**/overview/live/greeting', (route) =>
    route.fulfill({ json: { text: 'Greeting', audio: fixture.toString('base64') } }),
  );
  let intentional = false,
    checks = 0;
  await page.route('**/overview/live/opening-input', (route) => {
    checks++;
    return route.fulfill({
      json: intentional
        ? { addressed: true, transcript: 'How much rice is left?', inputLanguage: 'en-IN' }
        : { addressed: false },
    });
  });
  await page.route('**/overview/live/report', (route) => {
    if (reports > 0) assert.ok(route.request().postDataBuffer().includes(Buffer.from(previousId)));
    reports++;
    previousId = crypto.randomUUID();
    return route.fulfill({
      json: { id: previousId, text: 'Heard ' + reports, language: 'en-IN', voiceId: previousId },
    });
  });
  await page.route('**/overview/*/speech', (route) =>
    route.fulfill({ json: { audio: fixture.toString('base64') } }),
  );
  await page.goto(origin);
  for (const room of ['quiet', 'knock', 'echo', 'filler']) {
    await page.evaluate((room) => {
      window.room = room;
    }, room);
    const stopped = await page.evaluate(() => window.stoppedPlayback);
    await start();
    await state('Speaking').waitFor();
    if (room === 'filler') await page.evaluate(() => window.roomSound(0.42));
    if (room === 'knock') await page.evaluate(() => window.roomSound(0.09));
    await page.getByRole('button', { name: 'Refresh ledger' }).click();
    await page.waitForTimeout(400);
    assert.ok(await state('Speaking').count(), room + ' cut off the greeting');
    await state('Listening').waitFor();
    await page.waitForTimeout(1000);
    assert.equal(reports, 0, room + ' generated an unsolicited turn');
    assert.equal(
      await page.evaluate(() => window.stoppedPlayback),
      stopped,
      room + ' stopped playback before its natural end',
    );
    assert.equal(await page.evaluate(() => window.testTrack.readyState), 'live');
    await end();
  }
  assert.ok(checks > 0, 'The sustained filler reached the first-turn check');
  intentional = true;
  await start();
  await state('Speaking').waitFor();
  await page.evaluate(() => window.roomSound(0.55));
  await page.getByText('Heard 1', { exact: true }).waitFor();
  await state('Speaking').waitFor();
  await state('Listening').waitFor();
  await page.waitForTimeout(950);
  assert.equal(reports, 1, 'The reply echo must not submit a turn');
  await page.evaluate(() => window.roomSound(0.35));
  await page.getByText('Heard 2', { exact: true }).waitFor();
  assert.equal(reports, 2);
  await state('Speaking').waitFor();
  await state('Listening').waitFor();
  // Supply continuous sound: sending must work before the automatic endpoint.
  await page.evaluate(() => window.roomSound(2));
  await page.getByRole('button',{name:'Send question',exact:true}).click();
  await page.getByText('Heard 3',{exact:true}).waitFor();
  await state('Speaking').waitFor();
  await state('Listening').waitFor();
  assert.equal(reports,3,'manual send must post the captured question exactly once');
  await end();
  assert.equal(await page.evaluate(() => window.testTrack.readyState), 'ended');
  console.log(
    'Greeting survives noise, delayed speaker echo and ledger refresh. A deliberate interruption still works.',
  );
} finally {
  await browser.close();
  await new Promise((r) => server.close(r));
  await close();
  for (const fn of cleanup) await fn();
}
