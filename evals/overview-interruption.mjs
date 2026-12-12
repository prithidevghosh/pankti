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
        ? { decision:'ready', addressed: true, transcript: 'How much rice is left?', inputLanguage: 'en-IN' }
        : { decision:'background', addressed: false },
    });
  });
  await page.route('**/overview/live/turn-input', route=>route.fulfill({
    json:{decision:'ready',transcript:'How much rice is left?',inputLanguage:'en-IN'},
  }));
  let directed=false, replyChecks=0, holdReport, holdSpeech, failSpeech=false, syntheses=0;
  const playback=[];
  await page.route('**/overview/*/playback',async route=>{
    playback.push(route.request().postDataJSON().stage);
    await route.fulfill({json:{ok:true}});
  });
  await page.route('**/overview/live/reply-input',async route=>{
    replyChecks++;
    assert.ok(route.request().postDataBuffer().includes(Buffer.from(previousId)));
    await route.fulfill({json:directed?{decision:'ready',addressed:true,transcript:'And yesterday?',inputLanguage:'en-IN'}:{decision:'background',addressed:false}});
  });
  await page.route('**/overview/live/report', async (route) => {
    if (reports > 0) assert.ok(route.request().postDataBuffer().includes(Buffer.from(previousId)));
    reports++;
    if(holdReport)await holdReport;
    previousId = crypto.randomUUID();
    return route.fulfill({
      json: { id: previousId, text: 'Heard ' + reports, language: 'en-IN', voiceId: previousId },
    });
  });
  await page.route('**/overview/*/speech',async route=>{
    syntheses++;
    if(holdSpeech)await holdSpeech;
    if(failSpeech)return route.fulfill({status:502,json:{error:'Speech unavailable'}});
    await route.fulfill({json:{audio:fixture.toString('base64')}});
  });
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
  await page.waitForTimeout(450);
  let release,releaseReport;
  holdReport=new Promise(resolve=>{releaseReport=resolve;});
  holdSpeech=new Promise(resolve=>{release=resolve;});
  // Send the question manually, then make independent noise between the caption and the audio.
  await page.evaluate(() => window.roomSound(2));
  await page.getByRole('button',{name:'Send question',exact:true}).click();
  await state('Checking your shop').waitFor();
  await page.waitForTimeout(2250); // let the manually submitted sound die away
  await page.evaluate(()=>window.roomSound(.45));
  await page.waitForTimeout(1500);
  assert.ok(await state('Checking your shop').isVisible(),'Noise cancelled the pending shop lookup');
  releaseReport();holdReport=null;
  await page.getByText('Heard 3',{exact:true}).waitFor();
  await state('Preparing voice').waitFor();
  await page.waitForTimeout(150);
  const checkedDuringReport=replyChecks;
  assert.ok(checkedDuringReport>0,'Buffered sound should be checked against the newly saved answer');
  await page.evaluate(()=>window.roomSound(.45));
  await page.waitForTimeout(1500);
  assert.ok(replyChecks>checkedDuringReport,'Noise must reach the interruption check while speech is pending');
  assert.equal(reports,3);
  assert.ok(await state('Preparing voice').isVisible(),'Noise cancelled the pending answer');
  release();holdSpeech=null;
  await state('Speaking').waitFor();
  const stopped=await page.evaluate(()=>window.stoppedPlayback);
  const before=replyChecks;
  await page.evaluate(()=>window.roomSound(.45));
  await state('Listening').waitFor();
  await page.waitForTimeout(600);
  assert.ok(replyChecks>before,'Noise during playback was checked');
  assert.equal(await page.evaluate(()=>window.stoppedPlayback),stopped);
  assert.equal(reports,3);
  // Replay a saved answer and allow an intentional follow-up to interrupt it.
  const generated=syntheses;
  await page.getByRole('button',{name:'Play reply'}).click();
  await state('Speaking').waitFor();
  assert.equal(syntheses,generated,'Replay should use the downloaded audio');
  directed=true;failSpeech=true;
  await page.evaluate(()=>window.roomSound(.45));
  await page.getByText('Heard 4',{exact:true}).waitFor();
  await page.getByRole('alert').filter({hasText:'Tap Play reply'}).waitFor();
  assert.equal(reports,4);
  failSpeech=false;
  await page.getByRole('button',{name:'Play reply'}).click();
  await state('Speaking').waitFor();
  await state('Listening').waitFor();
  assert.equal(reports,4,'Retrying speech must not submit a second question or edit');
  await end();
  assert.equal(await page.evaluate(() => window.testTrack.readyState), 'ended');
  assert.ok(['started','finished','interrupted','failed'].every(stage=>playback.includes(stage)));
  console.log('Greeting, pending speech, playback with room noise, deliberate interruption, speech failure and replay passed.');
} finally {
  await browser.close();
  await new Promise((r) => server.close(r));
  await close();
  for (const fn of cleanup) await fn();
}
