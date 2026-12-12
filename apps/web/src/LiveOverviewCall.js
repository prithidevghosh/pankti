import { v4 as randomUUID } from 'uuid';
import {request} from './api.js';

function wave(pcm,rate){
  const header=new DataView(new ArrayBuffer(44));
  function tag(offset,label){for(const letter of label) header.setUint8(offset++,letter.charCodeAt(0));}
  tag(0,'RIFF');header.setUint32(4,36+pcm.byteLength,true);tag(8,'WAVE');tag(12,'fmt ');
  header.setUint32(16,16,true);header.setUint16(20,1,true);header.setUint16(22,1,true);
  header.setUint32(24,rate,true);header.setUint32(28,rate*2,true);
  header.setUint16(32,2,true);header.setUint16(34,16,true);tag(36,'data');
  header.setUint32(40,pcm.byteLength,true);
  return new Blob([header.buffer,pcm],{type:'audio/wav'});
}
export class LiveOverviewCall {
  constructor({phase, message, caption, period, changed}) {
    Object.assign(this,{phase,message,caption,period,changed});
    this.abort=new AbortController();
    this.turn=0;
  }
  async start() {
    this.context=new AudioContext();
    await this.context.resume();
    if(this.abort.signal.aborted) return;
    await request('/overview/live',{body:{},signal:this.abort.signal});
    await this.context.audioWorklet.addModule('/overview-microphone.js?v=2');
    if(this.abort.signal.aborted) return;
    this.phase('Opening microphone');
    const mic=await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:true,noiseSuppression:true,autoGainControl:true}});
    if(this.abort.signal.aborted){mic.getTracks().forEach(t=>t.stop());return;}
    this.mic=mic;
    this.input=this.context.createAnalyser();
    this.input.fftSize=2048;
    this.source=this.context.createMediaStreamSource(mic);
    this.source.connect(this.input);
    this.output=this.context.createAnalyser();
    this.output.fftSize=this.input.fftSize;
    this.output.connect(this.context.destination);
    this.frequencies=new Uint8Array(this.input.frequencyBinCount);
    this.processor=new AudioWorkletNode(this.context,'overview-microphone',{numberOfInputs:2});
    this.source.connect(this.processor,0,0);
    // Input 1 is only a reference for echo rejection. Only input 0 is recorded.
    this.output.connect(this.processor,0,1);
    this.processor.connect(this.context.destination); // The processor outputs silence.
    this.processor.port.onmessage=({data})=>this.handle(data).catch(e=>this.recover(e));
    let language=navigator.language;
    try{language=localStorage.getItem('pankti.voice.language') || language;}catch{}
    const turn=this.turn;
    this.pending=new AbortController();
    this.phase('Listening');
    try{
      const greeting=await request('/overview/live/greeting',{body:{language},signal:this.pending.signal});
      if(this.turn!==turn || this.abort.signal.aborted) return;
      this.caption(greeting.text,!greeting.audio,[]);
      if(greeting.audio) await this.play(greeting.audio,turn);
      else this.phase('Listening');
    }catch{
      if(this.turn===turn && !this.abort.signal.aborted) this.phase('Listening');
    }finally{
      if(!this.playing)this.guardInterruption(false);
    }
  }
  readVoiceBands(input,output) {
    if(!this.frequencies){input.fill(0);output.fill(0);return;}
    const hzPerBin=this.context.sampleRate/this.input.fftSize;
    for(const [analyser,bands] of [[this.input,input],[this.output,output]]){
      analyser.getByteFrequencyData(this.frequencies);
      let start=Math.max(1,Math.floor(80/hzPerBin));
      for(let i=0;i<bands.length;i++){
        const end=Math.min(this.frequencies.length,Math.max(start+1,Math.ceil(80*60**((i+1)/bands.length)/hzPerBin)));
        let peak=0;
        for(let bin=start;bin<end;bin++)peak=Math.max(peak,this.frequencies[bin]);
        bands[i]=peak/255;
        start=end;
      }
    }
  }
  guardInterruption(enabled){
    if(!this.abort.signal.aborted)this.processor?.port.postMessage({guardInterruption:enabled});
  }
  silence(){
    this.turn++;
    this.pending?.abort();
    this.guardInterruption(false);
    if(this.playing){this.playing.onended=null;this.playing.stop();this.playing.disconnect();this.playing=null;}
  }
  async handle(event) {
    if(this.abort.signal.aborted) return;
    if(event.type==='start'){
      this.silence();this.message('');this.phase('Listening to you');
    } else if(event.type==='end'){
        const turn=this.turn;
        const controller=new AbortController();this.pending=controller;
        this.phase('Checking your shop');
        const body=new FormData();
        body.append('turnId',randomUUID());
        body.append('audio',wave(event.pcm,event.rate),'question.wav');
        for(const [key,value] of Object.entries(this.period())) if(value) body.append(key,value);
        if(this.previousId) body.append('previousId',this.previousId);
        const report=await request('/overview/live/report',{body,signal:controller.signal});
        if(turn!==this.turn || this.abort.signal.aborted) return;
        this.previousId=report.id;
        this.caption(report.text,!report.voiceId,report.sections || []);
        try{localStorage.setItem('pankti.voice.language',report.language);}catch{}
        if(report.menuChanged || report.changed) this.changed();
        if(report.openTab) window.location.hash=report.openTab;
        if(!report.voiceId){this.phase('Listening');return;}
        this.phase('Preparing voice');
        const {audio}=await request('/overview/'+report.voiceId+'/speech',{body:{},signal:controller.signal});
        if(turn!==this.turn || this.abort.signal.aborted) return;
        await this.play(audio,turn);
    }
  }
  async play(audio,turn){
    const buffer=await this.context.decodeAudioData(Uint8Array.from(atob(audio),c=>c.charCodeAt(0)).buffer);
    if(turn!==this.turn || this.abort.signal.aborted) return;
    this.playing=this.context.createBufferSource();
    this.playing.buffer=buffer;
    this.playing.connect(this.output);
    this.playing.onended=()=>{this.playing?.disconnect();this.playing=null;this.guardInterruption(false);this.phase('Listening');};
    this.guardInterruption(true);
    this.phase('Speaking');this.playing.start();
  }
  recover(e){if(!this.abort.signal.aborted && e.name!=='AbortError'){this.message(e.message);this.phase('Listening');}}
  fail(text){this.close();this.message(text);this.phase('Idle');}
  close(){
    this.abort.abort();this.silence();
    this.processor?.port.close();this.processor?.disconnect();this.source?.disconnect();this.mic?.getTracks().forEach(t=>t.stop());
    if(this.context && this.context.state!=='closed') void this.context.close();
  }
}
