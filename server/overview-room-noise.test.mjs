// Exercise the actual AudioWorklet at the audio clock, independently of wall time.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
const source = readFileSync(new URL('../apps/web/public/overview-microphone.js', import.meta.url), 'utf8');
function microphone(rate, autoReady = true, guarded = false) {
  const events = [];
  let processor, probeId, Processor,
    clock = 0,
    seed = 7;
  vm.runInNewContext(source, {
    sampleRate: rate,
    AudioWorkletProcessor: class {
      port = { postMessage: (msg) => {
        if(msg.type==='pause') {
          probeId=msg.id;
          if(autoReady)return;
        }
        events.push({type:msg.type,at:clock/rate});
      } };
    },
    registerProcessor: (_, type) => {
      Processor = type;
    },
  });
  const module = guarded && new WebAssembly.Module(readFileSync(new URL(import.meta.resolve('@ozymandiasthegreat/vad/dist/libfvad.wasm'))));
  processor = new Processor({processorOptions:{vadModule:module}});
  processor.port.onmessage({ data: { guardInterruption: guarded } });
  return {
    events,
    id:()=>probeId,
    decide:(id,decision)=>processor.port.onmessage({data:{id,decision}}),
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
        if(autoReady && probeId){
          processor.port.onmessage({data:{id:probeId,decision:'ready'}});
          probeId=null;
        }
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

test('a thinking pause keeps the first phrase and rejects a stale completion after speech resumes',()=>{
  const mic=microphone(48000,false);
  mic.feed(.5,{speech:true});mic.feed(.8);
  const first=mic.id();
  mic.decide(first,'waiting');
  mic.feed(2);mic.feed(.7,{speech:true});mic.decide(first,'ready');
  mic.feed(.8);
  assert.notEqual(mic.id(),first);
  mic.decide(mic.id(),'ready');
  assert.deepEqual(mic.events.map(x=>x.type),['start','pause','resumed','pause','end']);
});

test('background conversation produces no shop turn and a manual send supersedes a pending check',()=>{
  const mic=microphone(16000,false);
  mic.feed(.7,{speech:true});mic.feed(.8);mic.decide(mic.id(),'background');
  mic.feed(.7,{speech:true});mic.feed(.8);
  const check=mic.id();mic.send();mic.decide(check,'ready');
  assert.deepEqual(mic.events.map(x=>x.type),['start','pause','discard','start','pause','end']);
});

test('short kitchen clatters cannot block the pause or repeatedly cancel the same question',()=>{
  const mic=microphone(48000,false);
  mic.feed(.6,{speech:true});
  for(let n=0;n<9;n++){
    mic.feed(.17);mic.feed(.018,{speech:true});
  }
  mic.feed(.025);
  assert.deepEqual(mic.events.map(e=>e.type),['start','pause']);
  mic.decide(mic.id(),'ready');
  assert.equal(mic.events.at(-1).type,'end');
});

test('the playback speech detector ignores a steady kitchen fan and brief knocks at device sample rates',()=>{
  for(const rate of [16000,44100,48000]){
    const mic=microphone(rate,true,true);
    mic.feed(1.5,{fan:true});
    for(let n=0;n<9;n++){
      mic.feed(.18,{fan:true});mic.feed(.015,{fan:true,speech:true});
    }
    mic.feed(.5,{fan:true});
    assert.ok(!mic.events.some(e=>e.type==='foregroundSpeech'),JSON.stringify(mic.events));
  }
});
