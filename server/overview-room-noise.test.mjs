// Exercise the actual AudioWorklet at the audio clock, independently of wall time.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
const source = readFileSync(new URL('../apps/web/public/overview-microphone.js', import.meta.url), 'utf8');
function microphone(rate) {
  const events = [];
  let Processor,
    clock = 0,
    seed = 7;
  vm.runInNewContext(source, {
    sampleRate: rate,
    AudioWorkletProcessor: class {
      port = { postMessage: (msg) => events.push({ type: msg.type, at: clock / rate }) };
    },
    registerProcessor: (_, type) => {
      Processor = type;
    },
  });
  const processor = new Processor();
  processor.port.onmessage({ data: { guardInterruption: false } });
  return {
    events,
    send: () => processor.port.onmessage({ data: { finish: true } }),
    feed(seconds, { fan = false, speech = false } = {}) {
      const end = clock + Math.round(seconds * rate);
      while (clock < end) {
        const samples = new Float32Array(128);
        for (let i = 0; i < samples.length; i++, clock++) {
          seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
          const t = clock / rate;
          const room = fan ? 0.024 * Math.sin(2 * Math.PI * 85 * t) + 0.012 * ((2 * seed) / 2 ** 32 - 1) : 0;
          const voice = speech
            ? (0.07 + 0.05 * Math.sin(2 * Math.PI * 4 * t)) *
              (Math.sin(t * 2 * Math.PI * 210) + 0.25 * Math.sin(t * 2 * Math.PI * 840))
            : 0;
          samples[i] = room + voice;
        }
        processor.process([[samples], []]);
      }
    },
  };
}
for (const rate of [16000, 48000])
  test('a question ends over steady fan noise at ' + rate + ' Hz', () => {
    const mic = microphone(rate);
    mic.feed(1.2, { fan: true });
    assert.deepEqual(mic.events, [], 'room noise alone opened a turn');
    mic.feed(1.4, { fan: true, speech: true });
    mic.feed(1.5, { fan: true });
    assert.deepEqual(
      mic.events.map((e) => e.type),
      ['start', 'end'],
    );
    assert.ok(mic.events[1].at < 3.8, 'question waited too long after speech finished');
    mic.feed(3, { fan: true });
    assert.equal(mic.events.length, 2, 'the fan opened another turn');
  });

test('a fan starting during a question does not hold the microphone open', () => {
  const mic = microphone(48000);
  mic.feed(0.5);
  mic.feed(0.6, { speech: true });
  mic.feed(0.6, { speech: true, fan: true });
  mic.feed(2, { fan: true });
  assert.deepEqual(
    mic.events.map((e) => e.type),
    ['start', 'end'],
  );
});

test('sending a question twice delivers one turn and listening resumes after release', () => {
  const mic = microphone(48000);
  mic.feed(0.5, { fan: true });
  mic.feed(0.5, { fan: true, speech: true });
  mic.send();
  mic.send();
  mic.feed(0.3, { fan: true, speech: true });
  mic.feed(0.3, { fan: true });
  mic.feed(0.7, { fan: true, speech: true });
  mic.feed(1.4, { fan: true });
  assert.deepEqual(
    mic.events.map((e) => e.type),
    ['start', 'end', 'start', 'end'],
  );
});
