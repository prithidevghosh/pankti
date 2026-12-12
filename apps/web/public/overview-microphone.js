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

class OverviewMicrophone extends AudioWorkletProcessor {
  constructor() {
    super();
    this.pre = [];
    this.frames = [];
    this.quiet = 0;
    this.onset = 0;
    this.floor = 0.001;
    this.playback = new PlaybackReference();
    this.guardInterruption = true;
    this.port.onmessage = ({ data }) => {
      this.guardInterruption = data.guardInterruption;
    };
  }
  process(inputs) {
    const samples = inputs[0]?.[0];
    if (!samples?.length) return true;
    this.playback.record(samples, inputs[1]?.[0]);
    const frame = Float32Array.from(samples);
    let sum = 0;
    for (const x of frame) sum += x * x;
    const level = Math.sqrt(sum / frame.length);
    const threshold = Math.max(0.006, Math.min(0.065, this.floor * 3.5));
    if (!this.frames.length) {
      this.pre.push(frame);
      if (this.pre.length > Math.ceil((sampleRate * 0.32) / frame.length)) this.pre.shift();
      const guarded = this.guardInterruption || this.playback.tail > 0;
      this.onset =
        level > threshold ? this.onset + frame.length : guarded ? Math.max(0, this.onset - 2 * frame.length) : 0;
      if (!this.onset) this.floor += (level - this.floor) * 0.005;
      if (this.onset < sampleRate * (guarded ? 0.16 : 0.055)) return true;
      if (this.playback.matchesMic()) {
        // Recheck shortly: a real speaker can begin talking over an echo.
        this.onset = sampleRate * 0.12;
        return true;
      }
      this.frames = this.pre;
      this.pre = [];
      this.quiet = 0;
      this.port.postMessage({ type: 'start' });
    } else this.frames.push(frame);
    this.quiet = level > threshold * 0.75 ? 0 : this.quiet + frame.length;
    if (this.quiet >= sampleRate * 0.72 || this.frames.length * frame.length >= sampleRate * 27) {
      const pcm = new Int16Array(this.frames.length * frame.length);
      let index = 0;
      for (const block of this.frames)
        for (const x of block) pcm[index++] = Math.round(Math.max(-1, Math.min(1, x)) * 32767);
      this.port.postMessage({ type: 'end', pcm, rate: sampleRate }, [pcm.buffer]);
      this.frames = [];
      this.onset = 0;
    }
    return true;
  }
}
registerProcessor('overview-microphone', OverviewMicrophone);
