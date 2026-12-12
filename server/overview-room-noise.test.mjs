// Exercise the actual AudioWorklet at the audio clock, independently of wall time.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
const source = readFileSync(new URL('../apps/web/public/overview-microphone.js', import.meta.url), 'utf8');
function microphone(rate, autoReady = true, guarded = false, useVad = guarded) {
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
  const module = useVad && new WebAssembly.Module(readFileSync(new URL(import.meta.resolve('@ozymandiasthegreat/vad/dist/libfvad.wasm'))));
  processor = new Processor({processorOptions:{vadModule:module}});
  processor.port.onmessage({ data: { guardInterruption: guarded } });
  return {
    events,
    id:()=>probeId,
    decide:(id,decision,heard)=>processor.port.onmessage({data:{id,decision,heard}}),
    neural: voice => {processor.neural = {observe() {}, current:true, voice, streak:voice ? 4 : 0};},
    detector: (voiced)=>{processor.foreground={observe:()=>voiced};},
    send: () => processor.port.onmessage({ data: { finish: true } }),
    feed(seconds, { fan = false, speech = false, gain = 1 } = {}) {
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
          samples[i] = gain * (room + voice);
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
  assert.deepEqual(mic.events.map(x=>x.type),['start','pause','continuation','pause','end']);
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

test('a ready sales question survives continuous non-speech and repeated room noise',()=>{
  const mic=microphone(48000,false);
  mic.detector(true);mic.feed(.85,{speech:true});mic.feed(.4);
  const id=mic.id();
  // Replay the failure boundary: the classifier is working while the mic stays loud.
  mic.detector(false);
  for(let i=0;i<7;i++){mic.feed(.16,{speech:true});mic.feed(.08);}
  mic.decide(id,'ready');
  assert.deepEqual(mic.events.map(e=>e.type),['start','pause','end']);
});

test('speech continuing during a slow check gets one complete recheck before a change can post',()=>{
  const mic=microphone(16000,false);
  mic.feed(.6,{speech:true});mic.feed(.5);
  const first=mic.id();
  mic.feed(.6,{speech:true});mic.feed(.6);mic.feed(.4,{speech:true});mic.feed(.6);
  assert.equal(mic.id(),first);
  mic.decide(first,'ready');mic.feed(.03);
  const second=mic.id();
  assert.notEqual(first,second);
  mic.decide(first,'ready');mic.decide(second,'ready');
  assert.deepEqual(mic.events.map(e=>e.type),['start','pause','pause','end']);
});

test('an uninterrupted long recording gets a final decision instead of silently expiring',()=>{
  const mic=microphone(16000,false);
  mic.feed(43,{speech:true});
  mic.decide(mic.id(),'ready');
  assert.deepEqual(mic.events.map(e=>e.type),['start','pause','end']);
});

test('a failed recognition checks the recorded turn once more and releases the mic on failure', () => {
  const mic = microphone(16000, false);
  mic.feed(.65, {speech:true}); mic.feed(.5);
  const first = mic.id();
  mic.decide(first, 'unavailable'); mic.feed(.03);
  assert.notEqual(mic.id(), first);
  mic.decide(mic.id(), 'unavailable');
  assert.deepEqual(mic.events.map(e => e.type), ['start', 'pause', 'pause', 'discard']);
  mic.feed(.65, {speech:true}); mic.feed(.5); mic.decide(mic.id(), 'ready');
  assert.equal(mic.events.at(-1).type, 'end');
});

test('early recognition cannot commit an edit if the user resumes during the hesitation window', () => {
  const mic = microphone(16000, false);
  mic.neural(true); mic.feed(.6, {speech:true});
  mic.neural(false); mic.feed(.23);
  const provisional = mic.id();
  mic.decide(provisional, 'ready');
  assert.deepEqual(mic.events.map(e => e.type), ['start', 'pause']);
  mic.neural(true); mic.feed(.32, {speech:true});
  mic.neural(false); mic.feed(.23);
  assert.notEqual(mic.id(), provisional);
  mic.decide(mic.id(), 'ready');
  assert.equal(mic.events.at(-1).type, 'pause');
  mic.feed(.25);
  assert.deepEqual(mic.events.map(e => e.type), ['start', 'pause', 'pause', 'end']);
});

test('a confirmed read is released once while later speech is captured as a new turn', () => {
  const mic=microphone(16000,false);
  mic.neural(true); mic.feed(.7,{speech:true});
  mic.neural(false); mic.feed(.55);
  const first=mic.id();
  mic.neural(true); mic.feed(.4,{speech:true});
  mic.decide(first,'ready',{transcript:'How many ingredients are in stock?',separableRead:true});
  assert.deepEqual(mic.events.map(e=>e.type),['start','pause','end','start']);
  mic.neural(false); mic.feed(.55);
  mic.decide(mic.id(),'ready',{transcript:'Which dishes are unavailable?'});
  assert.deepEqual(mic.events.map(e=>e.type),['start','pause','end','start','pause','end']);
});

test('persistent speech-like room noise cannot hold a twice-confirmed read or submit a partial edit', () => {
  const mic=microphone(16000,false);
  mic.neural(true); mic.feed(3.7,{speech:true});
  const read={transcript:'How many ingredients?',separableRead:true};
  mic.decide(mic.id(),'ready',read);
  assert.deepEqual(mic.events.map(e=>e.type),['start','pause']);
  mic.feed(1.4,{speech:true}); mic.decide(mic.id(),'ready',read);
  assert.deepEqual(mic.events.map(e=>e.type),['start','pause','pause','end','start']);
  mic.feed(3.7,{speech:true}); mic.decide(mic.id(),'ready',{transcript:'Set rice to'});
  assert.equal(mic.events.at(-1).type,'pause');
  mic.neural(false); mic.feed(.6); mic.decide(mic.id(),'ready',{transcript:'Set rice to two kilos'});
  assert.equal(mic.events.at(-1).type,'end');
});

test('a voice in a loud room is checked before it can pause playback; a close speaker can still interrupt', () => {
  const mic = microphone(16000, false, true);
  mic.neural(false);
  mic.feed(2, {fan:true, gain:3});
  mic.neural(true);
  mic.feed(.9, {fan:true, speech:true});
  assert.ok(mic.events.some(event => event.type === 'start'));
  assert.ok(!mic.events.some(event => event.type === 'foregroundSpeech'));
  mic.feed(.9, {speech:true, gain:7});
  assert.ok(mic.events.some(event => event.type === 'foregroundSpeech'));
});

test('a background verdict can release playback while a longer recording continues', () => {
  const mic = microphone(16000, false, true);
  mic.neural(true);
  mic.feed(3.7, {speech:true});
  assert.ok(mic.events.some(event => event.type === 'foregroundSpeech'));
  mic.decide(mic.id(), 'background');
  assert.equal(mic.events.at(-1).type, 'backgroundDuringPlayback');
  assert.ok(!mic.events.some(event => event.type === 'end' || event.type === 'discard'));
});

test('brief level dips inside resumed speech cannot commit an old partial transcript', () => {
  const mic = microphone(16000, false);
  mic.neural(true); mic.feed(.7, {speech:true});
  mic.neural(false); mic.feed(.24);
  const first = mic.id();
  mic.neural(true);
  for (let syllable = 0; syllable < 13; syllable++) {
    mic.feed(.032, {speech:true}); mic.feed(.008);
  }
  mic.decide(first, 'ready', {transcript:'Pankti, inventory'});
  mic.neural(false); mic.feed(.55);
  assert.ok(!mic.events.some(event => event.type === 'end'));
  assert.notEqual(mic.id(), first);
  mic.decide(mic.id(), 'ready', {transcript:'Which stock and which menu items are unavailable?'});
  assert.equal(mic.events.at(-1).type, 'end');
});
