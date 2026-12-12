// Isolated provider evaluation. No Pankti server, shop records or microphone access.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { readOverviewAloud } from '../server/providers.mjs';

import { testShop } from './hosted-turn-shop.mjs';
const paths = process.argv.slice(2);
const sentences = [
  ['यार पंक्ति, आज का सेल्स कितना हुआ है?', 'hi-IN'],
  ['पंक्ति, मैं आपसे यह पूछना चाहता हूँ कि हमारी रसोई में', 'hi-IN'],
  ['अभी कितना चावल बचा है?', 'hi-IN'],
  ['Amit, please put those spoons on the table.', 'en-IN'],
  ['कॉलीफ्लॉवर खत्म हो गया है किचन में, स्टॉक को ज़ीरो कर दो।', 'hi-IN'],
];
assert.ok(
  (paths[0] === '--track' && paths.length === 2) ||
    paths.length === 5 ||
    (paths.length === 1 && paths[0] === '--synthesize'),
  'Supply five audio files (sales, unfinished phrase, continuation, side conversation, stock update), --synthesize, or --track DIRECTORY.',
);
const rate = 24000;
async function clip(index) {
  const synth = paths[0] === '--synthesize';
  const input = synth ? Buffer.from(await readOverviewAloud(...sentences[index]), 'base64') : undefined;
  const bytes = execFileSync(
    'ffmpeg',
    [
      '-loglevel',
      'error',
      '-i',
      synth ? 'pipe:0' : paths[index],
      '-ac',
      '1',
      '-ar',
      String(rate),
      '-f',
      's16le',
      'pipe:1',
    ],
    { input },
  );
  const pcm = new Int16Array(bytes.buffer, bytes.byteOffset, bytes.length / 2);
  const start = pcm.findIndex((x) => Math.abs(x) > 260),
    last = pcm.findLastIndex((x) => Math.abs(x) > 260);
  assert.ok(start >= 0 && last > start, 'Expected an audible fixture');
  return pcm.slice(start, last + 1);
}
async function buildTrack() {
  const [sales, opening, ending, side, stock] = await Promise.all(sentences.map((_, i) => clip(i)));
  const passages = [];
  let seconds = 5;
  function add(name, audio, gain = 1) {
    passages.push({ name, audio, gain, start: seconds, end: seconds + audio.length / rate });
    seconds += audio.length / rate;
  }
  add('sales', sales);
  seconds += 4.8;
  add('opening', opening);
  seconds += 0.8;
  add('ending', ending);
  seconds += 5;
  add('side', side, 0.28);
  seconds += 5;
  add('repeat', sales);
  seconds += 5;
  add('stock', stock);
  seconds += 5;
  const track = Buffer.alloc(Math.ceil(seconds * rate) * 2);
  let random = 7;
  for (let i = 0; i < track.length / 2; i++) {
    const t = i / rate;
    random = (Math.imul(random, 1664525) + 1013904223) >>> 0;
    const hiss = (random / 2 ** 32) * 2 - 1;
    const hit = t % 0.73;
    const fan = 0.018 * Math.sin(2 * Math.PI * 91 * t) + 0.008 * hiss;
    const clink =
      0.145 *
      Math.exp(-hit * 65) *
      (Math.sin(2 * Math.PI * 1950 * t) + 0.6 * Math.sin(2 * Math.PI * 2830 * t));
    track.writeInt16LE(Math.round(32767 * (fan + clink)), i * 2);
  }
  for (const { audio, gain, start } of passages) {
    const offset = Math.round(start * rate);
    for (let i = 0; i < audio.length; i++) {
      const at = (i + offset) * 2,
        s = track.readInt16LE(at) + Math.round(audio[i] * gain);
      track.writeInt16LE(Math.max(-32768, Math.min(32767, s)), at);
    }
  }
  return { track, passages, seconds };
}
function loadTrack(directory) {
  const { rate: storedRate, passages } = JSON.parse(readFileSync(join(directory, 'passages.json'), 'utf8'));
  assert.equal(storedRate, rate);
  const track = readFileSync(join(directory, 'track.s16le'));
  return { track, passages, seconds: track.length / (rate * 2) };
}
const { track, passages, seconds } = paths[0] === '--track' ? loadTrack(paths[1]) : await buildTrack();
// Export the same annotated track for an entirely offline endpoint comparison.
if (process.env.TURN_EVAL_EXPORT_DIR) {
  const output = process.env.TURN_EVAL_EXPORT_DIR;
  writeFileSync(join(output, 'track.s16le'), track, { flag: 'wx' });
  writeFileSync(
    join(output, 'passages.json'),
    JSON.stringify({
      rate,
      passages: passages.map(({ name, start, end }) => ({ name, start, end })),
    }),
    { flag: 'wx' },
  );
  process.exit(0);
}
const modes = process.env.TURN_EVAL_MODES?.split(',') || ['sarvam', 'openai-medium'];
assert.ok(modes.every((m) => ['sarvam', 'sarvam-pipecat', 'openai-medium', 'openai-high'].includes(m)));
async function evaluate(mode) {
  const sarvam = mode.startsWith('sarvam');
  const manual = mode === 'sarvam-pipecat';
  let windows = [];
  if (manual) {
    const decisions = JSON.parse(readFileSync(process.env.TURN_EVAL_DECISIONS, 'utf8'));
    assert.equal(
      decisions.sha256,
      createHash('sha256').update(track).digest('hex'),
      'Use the identical audio track',
    );
    windows = decisions.events
      .filter((e) => e.decision !== 'wait')
      .map((e) => ({
        start: e.start_s * 1000,
        end: e.at_s * 1000 + e.compute_ms,
      }));
  }
  const secret = sarvam ? process.env.SARVAM_API_KEY : process.env.OPENAI_API_KEY;
  assert.ok(secret, 'Provider key missing for ' + mode);
  const wireRate = sarvam ? 16000 : rate;
  const audio = sarvam
    ? execFileSync(
        'ffmpeg',
        [
          '-loglevel',
          'error',
          '-f',
          's16le',
          '-ar',
          String(rate),
          '-ac',
          '1',
          '-i',
          'pipe:0',
          '-ar',
          '16000',
          '-f',
          's16le',
          'pipe:1',
        ],
        { input: track, maxBuffer: track.length },
      )
    : track;
  const shop = await testShop();
  const url = sarvam
    ? 'wss://api.sarvam.ai/speech-to-text-realtime/ws?model=saaras%3Av4&language_code=auto&stream_type=fast&return_timestamps=true'
    : 'wss://api.openai.com/v1/realtime?model=gpt-realtime-mini';
  const ws = new WebSocket(url + (manual ? '&endpointing=manual' : ''), {
    headers: sarvam ? { 'api-subscription-key': secret } : { authorization: 'Bearer ' + secret },
  });
  const config = Promise.withResolvers();
  const items = new Map(),
    jobs = [];
  let epoch,
    error,
    windowIndex = 0,
    speaking = false;
  const clock = () => Math.round(performance.now() - epoch);
  function stop(why) {
    error = why;
    config.reject(why);
  }
  const timer = setTimeout(() => stop(Error('Timed out configuring ' + mode)), 12000);
  ws.addEventListener('error', (e) => stop(Error(e.message)));
  ws.addEventListener('close', (e) => stop(Error('Closed ' + mode + ' ' + e.code)));
  function configured() {
    clearTimeout(timer);
    config.resolve();
  }
  function finalText(row, text, language) {
    if (!text?.trim() || row.textEvent != null) return;
    row.text = text;
    row.textEvent = clock();
    // Keep each conversation ordered while its websocket continues receiving audio.
    const job = (jobs.at(-1) || Promise.resolve()).then(async () => {
      row.shop = await shop.hear(text, language, clock);
    });
    job.catch(stop);
    jobs.push(job);
  }
  ws.addEventListener('message', ({ data }) => {
    const e = JSON.parse(data);
    if (e.type === 'error' || e.event === 'error') {
      stop(Error([e.error?.code || e.code, e.error?.message || e.message].join(' ')));
      return;
    }
    if (sarvam) {
      if (e.event === 'session.begin') {
        configured();
        return;
      }
      if (e.utterance_idx == null) return;
      const row = items.get(e.utterance_idx) || {};
      // Manual mode's service timestamps exclude unsubmitted room audio.
      const window =
        manual &&
        windows[items.has(e.utterance_idx) ? [...items.keys()].indexOf(e.utterance_idx) : items.size];
      if (window)
        Object.assign(row, {
          start: window.start,
          end: window.end,
          startEvent: window.start,
          endEvent: window.end,
        });
      if (!manual && e.event === 'vad.speech_start') row.startEvent = clock();
      if (!manual && e.event === 'vad.speech_end') row.endEvent = clock();
      if (!manual && e.speech_start_s != null) row.start = Math.round(e.speech_start_s * 1000);
      if (!manual && e.speech_end_s != null) row.end = Math.round(e.speech_end_s * 1000);
      if (e.event === 'transcript.partial' && e.text?.trim() && row.partialEvent == null)
        row.partialEvent = clock();
      if (e.event === 'transcript.final') finalText(row, e.text, e.language);
      items.set(e.utterance_idx, row);
      return;
    }
    if (e.type === 'session.created') {
      ws.send(
        JSON.stringify({
          type: 'session.update',
          session: {
            type: 'realtime',
            output_modalities: ['text'],
            audio: {
              input: {
                format: { type: 'audio/pcm', rate },
                noise_reduction: { type: 'near_field' },
                transcription: { model: 'gpt-4o-mini-transcribe' },
                turn_detection: {
                  type: 'semantic_vad',
                  eagerness: mode.slice(7),
                  create_response: false,
                  interrupt_response: false,
                },
              },
            },
          },
        }),
      );
      return;
    }
    if (e.type === 'session.updated') {
      configured();
      return;
    }
    if (e.type === 'response.created') {
      stop(Error('Unexpected provider-generated answer'));
      return;
    }
    if (!e.item_id) return;
    const row = items.get(e.item_id) || {};
    if (e.type === 'input_audio_buffer.speech_started')
      Object.assign(row, { start: e.audio_start_ms, startEvent: clock() });
    if (e.type === 'input_audio_buffer.speech_stopped')
      Object.assign(row, { end: e.audio_end_ms, endEvent: clock() });
    // Realtime input transcription does not supply a language code here.
    if (e.type === 'conversation.item.input_audio_transcription.completed')
      finalText(row, e.transcript, undefined);
    if (e.type === 'conversation.item.input_audio_transcription.failed')
      row.transcriptionError = e.error?.code;
    items.set(e.item_id, row);
  });
  try {
    await config.promise;
    epoch = performance.now();
    const block = wireRate * 2 * 0.04;
    for (let offset = 0; offset < audio.length; offset += block) {
      if (error) throw error;
      const due = epoch + (offset / (wireRate * 2)) * 1000;
      if (due > performance.now()) await delay(due - performance.now());
      let begin = offset;
      if (manual) {
        const elapsed = (offset / (wireRate * 2)) * 1000;
        if (speaking && elapsed >= windows[windowIndex].end) {
          ws.send(JSON.stringify({ event: 'speech_end' }));
          speaking = false;
          windowIndex++;
        }
        if (!speaking) {
          if (!windows[windowIndex] || elapsed < windows[windowIndex].start) continue;
          ws.send(JSON.stringify({ event: 'speech_start' }));
          speaking = true;
          // Release the local ring buffer so the first consonant reaches STT.
          begin = Math.max(0, offset - wireRate * 2 * 0.16);
        }
      }
      const payload = audio.subarray(begin, offset + block).toString('base64');
      ws.send(
        JSON.stringify(
          sarvam
            ? { event: 'audio_input', audio: payload }
            : { type: 'input_audio_buffer.append', audio: payload },
        ),
      );
    }
    await delay(1200);
    if (error) throw error;
    await Promise.all(jobs);
    if (manual)
      assert.equal(
        [...items.values()].filter((r) => r.textEvent != null).length,
        windows.length,
        'Missing final transcript for a local endpoint',
      );
    const turns = [...items.values()]
      .filter((r) => r.startEvent != null)
      .map((r) => {
        const overlap = passages.filter(
          (p) =>
            p.start * 1000 < (r.end ?? r.endEvent ?? seconds * 1000) &&
            p.end * 1000 > (r.start ?? r.startEvent),
        );
        const first = overlap[0],
          last = overlap.at(-1);
        const afterLast = (t) => (t != null && last ? Math.round(t - last.end * 1000) : null);
        return {
          ...r,
          clips: overlap.map((p) => p.name),
          startDelayMs: first ? Math.round(r.startEvent - first.start * 1000) : null,
          stopDelayMs: afterLast(r.endEvent),
          transcriptDelayMs: afterLast(r.textEvent),
          actionOrAnswerMs: afterLast(r.shop?.savedAt),
          firstAudioMs: afterLast(r.shop?.audioAt),
        };
      });
    console.log(
      JSON.stringify(
        {
          mode,
          initialNoiseStarts: turns.filter((r) => r.startEvent < 5000).length,
          noiseOnlyTurns: turns.filter((r) => !r.clips.length).length,
          joinedHesitation: turns.some((r) => r.clips.includes('opening') && r.clips.includes('ending')),
          turns,
          state: await shop.state(),
        },
        null,
        2,
      ),
    );
  } finally {
    clearTimeout(timer);
    ws.close();
    await Promise.allSettled(jobs);
    await shop.close();
  }
}
const results = await Promise.allSettled(modes.map(evaluate));
for (const result of results)
  if (result.status === 'rejected') {
    console.error(result.reason);
    process.exitCode = 1;
  }
