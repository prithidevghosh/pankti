// Detect turns on the audio clock so UI rendering does not clip the first word.
// Match the mic against recent speaker output. A loudspeaker echo arrives later
// and at a different volume. Downsampling keeps the delay search off the UI
// thread and bounded; no recordings are retained beyond this short window.
class PlaybackReference {
  constructor() {
    this.hop = Math.max(1, Math.round(sampleRate / 2000));
    this.rate = sampleRate / this.hop;
    this.mic = new Float32Array(1024);
    this.speaker = new Float32Array(1024);
    this.index = 0;
    this.samples = 0;
    this.micSum = 0;
    this.speakerSum = 0;
    this.tail = 0;
  }
  record(mic, speaker) {
    let loud = false;
    for (let i = 0; i < mic.length; i++) {
      const out = speaker?.[i] ?? 0;
      loud ||= Math.abs(out) > 0.001;
      this.micSum += mic[i];
      this.speakerSum += out;
      if (++this.samples === this.hop) {
        const slot = this.index++ & 1023;
        this.mic[slot] = this.micSum / this.hop;
        this.speaker[slot] = this.speakerSum / this.hop;
        this.micSum = this.speakerSum = this.samples = 0;
      }
    }
    this.tail = loud ? sampleRate * 0.32 : Math.max(0, this.tail - mic.length);
  }
  matchesMic() {
    if (!this.tail) return false;
    const len = Math.round(this.rate * 0.064),
      last = this.index - 1;
    let micPower = 0;
    for (let i = 0; i < len; i++) micPower += this.mic[(last - i) & 1023] ** 2;
    if (micPower < 1e-8) return false;
    for (let delay = 0; delay <= Math.ceil(0.32 * this.rate); delay++) {
      let product = 0,
        power = 0;
      for (let i = 0; i < len; i++) {
        const ref = this.speaker[(last - delay - i) & 1023];
        product += ref * this.mic[(last - i) & 1023];
        power += ref * ref;
      }
      // Squared normalised correlation is independent of gain and polarity.
      if (power > 1e-8 && product * product > 0.6 * power * micPower) return true;
    }
    return false;
  }
}

// Measure the room in short RMS windows. Learn a stable background even
// during a turn, when waiting for absolute silence would keep it open.
class RoomLevel {
  constructor() {
    this.floor = 0;
    this.elapsed = 0;
    this.count = 0;
    this.energy = 0;
    this.minimum = Infinity;
    this.maximum = 0;
    this.steady = 0;
  }
  observe(energy, size) {
    this.elapsed += size;
    this.count += size;
    this.energy += energy;
    if (this.count < sampleRate * .015) return;
    const rms = Math.sqrt(this.energy / this.count);
    let low = Math.min(this.minimum, rms), high = Math.max(this.maximum, rms);
    if (high > low * 1.3 + .0005) {
      low = high = rms;
      this.steady = 0;
    }
    this.steady += this.count;
    this.minimum = low;
    this.maximum = high;
    // At mic startup establish the floor before the first onset. Later
    // require a longer steady interval so individual syllables don't raise it.
    const warmup = this.elapsed < sampleRate * .12 && high < .055;
    if (this.steady >= sampleRate * (warmup ? .042 : .65)) this.floor = low;
    else if (rms < this.floor) this.floor += (rms - this.floor) * .25;
    this.count = this.energy = 0;
  }
}

// Classify 20 ms of 16 kHz microphone audio at a time for barge-in and endpointing.
class ForegroundSpeech {
  constructor(module) {
    this.vad = new WebAssembly.Instance(module).exports;
    this.handle = this.vad.fvad_new();
    this.vad.fvad_set_sample_rate(this.handle, 16000);
    this.vad.fvad_set_mode(this.handle, 3);
    this.ptr = this.vad.malloc(640);
    this.pcm = new Int16Array(this.vad.memory.buffer, this.ptr, 320);
    this.index = this.phase = this.sum = this.count = this.voiced = 0;
  }
  observe(frame) {
    for (const sample of frame) {
      this.sum += sample;
      this.count++;
      this.phase += 16000;
      if (this.phase < sampleRate) continue;
      this.phase -= sampleRate;
      this.pcm[this.index++] = Math.max(-1,Math.min(1,this.sum/this.count))*32767;
      this.sum = this.count = 0;
      if (this.index < this.pcm.length) continue;
      this.index = 0;
      const speech = this.vad.fvad_process(this.handle, this.ptr, this.pcm.length) === 1;
      this.recentVoice = speech;
      this.voiced = speech ? Math.min(10,this.voiced+1) : Math.max(0,this.voiced-2);
    }
    return this.voiced >= 8;
  }
}

// Supply 32 ms, 16 kHz frames to the model off the real-time audio thread.
// At most one inference is in flight. Discard stale scores on a stalled device.
class LocalSpeech {
  constructor(port) {
    this.port = port;
    this.samples = new Float32Array(512);
    this.index = this.phase = this.total = this.count = this.sequence = this.streak = 0;
    this.last = -Infinity;
    port.onmessage = ({data}) => {
      if (data.ready) { this.ready = true; return; }
      if (data.unavailable) { this.ready = false; return; }
      this.busy = false;
      if (this.sequence - data.sequence > 4) { this.streak = 0; return; }
      this.streak = data.score >= .75 ? (this.last + 2 >= data.sequence ? this.streak + 1 : 1) : 0;
      this.last = data.sequence;
      this.voice = data.score >= .5;
    };
  }
  observe(frame) {
    if (!this.ready) return;
    for (const sample of frame) {
      this.total += sample;
      this.count++;
      this.phase += 16000;
      if (this.phase < sampleRate) continue;
      this.phase -= sampleRate;
      this.samples[this.index++] = this.total / this.count;
      this.total = this.count = 0;
      if (this.index < 512) continue;
      this.index = 0;
      this.sequence++;
      if (this.busy) continue;
      this.busy = true;
      const samples = this.samples;
      this.samples = new Float32Array(512);
      this.port.postMessage({samples, sequence:this.sequence}, [samples.buffer]);
    }
  }
  get current() { return this.ready && this.sequence - this.last <= 4; }
}

class OverviewMicrophone extends AudioWorkletProcessor {
  constructor(options) {
    super();
    const module = options?.processorOptions?.vadModule;
    this.foreground = module ? new ForegroundSpeech(module) : null;
    this.pre = [];
    this.frames = [];
    this.quiet = 0;
    this.onset = 0;
    this.floor = 0.001;
    this.playback = new PlaybackReference();
    this.room = new RoomLevel();
    this.guardInterruption = true;
    this.waitForRelease = false;
    this.sequence = 0;
    this.quietRoomSamples = 0;
    this.sinceQuietRoom = 0;
    this.prominent = 0;
    this.burst = 0;
    this.probe = null;
    this.port.onmessage = ({ data }) => {
      if (data.speechPort) this.neural = new LocalSpeech(data.speechPort);
      if (data.speechUnavailable && this.neural) this.neural.ready = false;
      if (data.finish && this.frames.length) {
        this.finish();
        this.waitForRelease = true;
      }
      if (this.probe && data.id === this.probe.id && data.decision) {
        if(this.probe.final){
          if(data.decision==='ready')this.acceptVerdict(data);
          else this.discard('Please ask again, or tap Send question when you finish.');
        }else if(this.probe.changed || this.probe.provisional){
          // Chatter can keep the recording open after an unrelated fragment.
          // Resume the held reply while the next fragment is still checked.
          if(this.guardInterruption && this.announcedSpeech && data.decision==='background')
            this.port.postMessage({type:'backgroundDuringPlayback'});
          const read = data.decision==='ready' && data.heard?.separableRead && data.heard.transcript;
          if(read && ((!this.probe.provisional && this.probe.settled) || read === this.previousReadyRead)){
            // A complete read can be answered while a later utterance is checked.
            // Retain every frame received since the classified snapshot.
            const tail=this.frames.slice(this.probe.frameCount);
            const quiet=this.quiet;
            this.port.postMessage({type:'end',heard:data.heard,splitRead:true});
            this.resetTurn();
            this.frames=tail;
            this.quiet=quiet;
            this.announcedSpeech=true;
            this.port.postMessage({type:'start'});
          }else{
            this.previousReadyRead=read || null;
            this.recheckAt=this.frames.length;
            this.probe=null;
          }
        }else if(this.burst || this.quiet < this.probe.minQuiet)this.probe.verdict=data;
        else this.acceptVerdict(data);
      }
      if (typeof data.guardInterruption === 'boolean') this.guardInterruption = data.guardInterruption;
    };
  }
  acceptVerdict(data) {
    if (data.decision === 'ready') {
      this.port.postMessage({type:'end', heard:data.heard});
      this.resetTurn();
    } else if (data.decision === 'unavailable') {
      if (this.retried) this.discard('Couldn’t check your question. Please ask again.');
      else {
        this.retried = true;
        this.probe = null;
      }
    } else if (data.decision === 'background') this.discard();
    else this.probe.waiting = true;
  }
  hearsPlayback(){
    if(this.echoHold)return true;
    if(!this.playback.matchesMic())return false;
    this.echoHold=sampleRate*.065;
    return true;
  }
  process(inputs) {
    const samples = inputs[0]?.[0];
    if (!samples?.length || this.probe?.final) return true;
    this.playback.record(samples, inputs[1]?.[0]);
    this.echoHold=Math.max(0,(this.echoHold || 0)-samples.length);
    const frame = Float32Array.from(samples);
    let sum = 0;
    for (const x of frame) sum += x * x;
    const level = Math.sqrt(sum / frame.length);
    this.room.observe(sum, frame.length);
    this.quietRoomSamples = level < .005 ? this.quietRoomSamples + frame.length : 0;
    this.sinceQuietRoom = this.quietRoomSamples >= sampleRate * .08 ? 0 : this.sinceQuietRoom + frame.length;
    const threshold = this.room.floor >= .004
      ? this.room.floor * 1.9
      : Math.max(.006, Math.min(.065, this.floor * 3.5));
    this.neural?.observe(frame);
    const detected = this.foreground?.observe(frame);
    const neural = this.neural?.current;
    const voiced = neural ? this.neural.streak >= 4 : detected;
    // Learn the level of a changing restaurant crowd between voiced frames.
    // A steady-fan estimate alone stays near zero in speech-shaped babble.
    if(neural && !this.neural.voice){
      const weight=1-Math.exp(-frame.length/(sampleRate*.45));
      this.ambient=(this.ambient || 0)+(level-(this.ambient || 0))*weight;
    }
    const ambient=Math.max(this.room.floor,this.ambient || 0);
    const audible=level>Math.max(.001,ambient*1.20);
    const speaking = neural ? audible && this.neural.voice :
      level > threshold * .75 && (!this.foreground || voiced || this.foreground.recentVoice);
    if (this.waitForRelease) {
      if (!speaking) this.quiet += frame.length;
      else this.quiet = 0;
      if (this.quiet >= sampleRate * (neural ? .45 : .12)) this.waitForRelease = false;
      return true;
    }
    if (!this.frames.length) {
      this.pre.push(frame);
      if (this.pre.length > Math.ceil((sampleRate * 0.32) / frame.length)) this.pre.shift();
      const guarded = this.guardInterruption || this.playback.tail > 0;
      this.onset =
        level > threshold ? this.onset + frame.length : guarded ? Math.max(0, this.onset - 2 * frame.length) : 0;
      if (!this.onset) this.floor += (level - this.floor) * 0.005;
      // A loud clink cannot open an utterance while a speech classifier is available.
      if (neural) {
        if (!audible || level < ambient*1.65 || (guarded || ambient>.02 ? !voiced : !this.neural.voice)) return true;
      } else if (this.foreground && !(guarded ? voiced : this.foreground.recentVoice || voiced)) {
        return true;
      }
      const rapidOnset = voiced && (neural || (guarded && level > threshold * .75));
      if (!rapidOnset && this.onset < sampleRate * (guarded ? .16 : .055)) return true;
      if (this.hearsPlayback()) {
        // Recheck shortly: a real speaker can begin talking over an echo.
        this.onset = sampleRate * 0.12;
        return true;
      }
      // Use the room before this utterance. A close speaker arriving in a
      // quiet room can otherwise raise the measured floor with their first word.
      this.crowdedTurn = ambient > .025 && this.sinceQuietRoom >= sampleRate * .6;
      this.frames = this.pre;
      this.pre = [];
      this.quiet = 0;
      this.port.postMessage({ type: 'start' });
    } else this.frames.push(frame);
    // Chatter can be speech at exactly the level of the room. Keep recording it
    // for the addressed-turn check, but only preempt playback acoustically for
    // a sustained voice that stands out from that room.
    const required = sampleRate * .15;
    const distinctVoice = voiced && level > ambient * 3.5;
    this.prominent = distinctVoice ? Math.min(required, this.prominent + frame.length) : Math.max(0, this.prominent - frame.length);
    const foreground = neural ? (this.crowdedTurn ? this.prominent >= required : audible) : level > threshold * .75;
    if (this.guardInterruption && voiced && foreground && !this.announcedSpeech && !this.hearsPlayback()) {
      this.announcedSpeech = true;
      this.port.postMessage({type:'foregroundSpeech'});
    }
    // Loud non-speech can persist for seconds in a kitchen. Use the local speech
    // detector on the captured turn as well as during playback. Its history
    // bridges short gaps within a word. Energy alone is the compatibility fallback.
    // A syllable crosses the room level repeatedly. Small dips inside a VAD
    // speech frame must not erase all evidence of the speaker resuming.
    if (speaking) this.burst = Math.min(sampleRate * .16, this.burst + frame.length);
    else if (neural && this.neural.voice) this.burst = Math.max(0, this.burst - frame.length);
    else this.burst = 0;
    this.quiet = this.burst >= sampleRate * .045 ? 0 : this.quiet + frame.length;
    if(this.probe && !this.probe.changed && this.quiet >= sampleRate * .45) this.probe.settled=true;
    if (this.probe && !this.probe.changed && this.burst >= sampleRate * (neural ? .064 : .12)) {
      if(this.probe.waiting || this.probe.verdict)this.probe=null;
      else this.probe.changed=true;
    }
    if (this.probe?.verdict && !speaking && this.quiet >= this.probe.minQuiet) {
      const verdict=this.probe.verdict;
      this.probe.verdict=null;
      this.acceptVerdict(verdict);
      if (!this.frames.length) return true;
    }
    if(this.frames.length*frame.length >= sampleRate*42){
      // Give the whole bounded recording one final semantic decision, even when
      // the room never settles. Never post a partial edit on a timeout.
      this.checkTurn(true);
    }else if (!this.probe && !speaking && this.quiet >= sampleRate * (neural ? .20 : .30)) {
      // Overlap recognition with the hesitation window. Only a complete,
      // still-current verdict can reach the shop after the full quiet window.
      this.checkTurn(false, neural ? sampleRate * .45 : 0);
    }else if (neural && !this.probe && (this.frames.length-(this.recheckAt || 0))*frame.length >=
      sampleRate*(this.previousReadyRead ? 1.2 : 3.5)) {
      // Babble can keep the VAD active past the last word. Ask for a provisional
      // transcript even then. Only an independently confirmed, repeated read can
      // be released without a quiet endpoint, and the subsequent audio is kept.
      this.checkTurn(false, sampleRate*.45, true);
    }else if(this.probe?.waiting && !this.probe.prompted && this.quiet >= sampleRate * 2) {
      this.probe.prompted = true;
      this.announcedSpeech = false;
      this.port.postMessage({type:'continuation'});
    }else if(this.probe?.waiting && this.quiet >= sampleRate * 8) {
      this.discard('Please ask again, or tap Send question when you finish.');
    }
    return true;
  }
  checkTurn(final, minQuiet = 0, provisional = false) {
    this.probe={id:++this.sequence,final,minQuiet,provisional,frameCount:this.frames.length};
    const pcm=this.samples();
    this.port.postMessage({type:'pause',id:this.probe.id,pcm,rate:sampleRate,quietMs:Math.round(1000*this.quiet/sampleRate)},[pcm.buffer]);
  }
  discard(hint) {
    this.port.postMessage({type:'discard',hint});
    this.resetTurn();
  }
  resetTurn() {
    this.previousReadyRead=null;this.recheckAt=0;
    this.retried=false;
    this.announcedSpeech=false;
    this.prominent=0;
    this.frames=[];
    this.onset=this.quiet=this.burst=0;
    this.probe=null;
  }
  samples() {
    const pcm = new Int16Array(this.frames.length * this.frames[0].length);
    let index = 0;
    for (const block of this.frames)
      for (const x of block) pcm[index++] = Math.round(Math.max(-1, Math.min(1, x)) * 32767);
    return pcm;
  }
  finish() {
    const pcm=this.samples();
    this.port.postMessage({ type: 'end', pcm, rate: sampleRate }, [pcm.buffer]);
    this.resetTurn();
  }
}
registerProcessor('overview-microphone', OverviewMicrophone);
