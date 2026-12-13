import vadUrl from '@ozymandiasthegreat/vad/dist/libfvad.wasm?url';
import { v4 as randomUUID } from 'uuid';
import {StreamedReply} from './StreamedReply.js';
import {request} from './api.js';

let compiledVad;
function loadVad(){
  compiledVad ??= fetch(vadUrl).then(response=>{
    if(!response.ok)throw Error('Unable to load speech detection.');
    return response.arrayBuffer();
  }).then(bytes=>WebAssembly.compile(bytes)).catch(()=>{compiledVad=null;return null;});
  return compiledVad;
}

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
  constructor({phase, message, caption, period, changed, replayable}) {
    Object.assign(this,{phase,message,caption,period,changed,replayable});
    this.abort=new AbortController();
    this.turn=0;
    this.opening=true;
    this.playbackTailUntil=0;
  }
  async start() {
    this.context=new AudioContext();
    // Warm the local classifier while the call and microphone are opening.
    try {
      const channel = new MessageChannel();
      this.speechWorker = new Worker(new URL('./voice/speech-worker.js', import.meta.url), {type:'module'});
      this.speechWorker.onerror = () => this.processor?.port.postMessage({speechUnavailable:true});
      this.speechWorker.postMessage(channel.port1, [channel.port1]);
      this.speechPort = channel.port2;
    } catch { this.speechWorker?.terminate(); }
    await this.context.resume();
    if(this.abort.signal.aborted) return;
    await request('/overview/live',{body:{},signal:this.abort.signal});
    const [vadModule]=await Promise.all([loadVad(),this.context.audioWorklet.addModule('/overview-microphone.js?v=14')]);
    if(this.abort.signal.aborted) return;
    this.phase('Opening microphone');
    const mic=await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:true,noiseSuppression:true,autoGainControl:true}});
    if(this.abort.signal.aborted){mic.getTracks().forEach(t=>t.stop());return;}
    this.mic=mic;
    this.captureId=randomUUID();
    this.activity('micReady');
    const track=mic.getAudioTracks()[0];
    track.onended=()=>{if(!this.abort.signal.aborted){this.activity('micUnavailable');this.fail('Microphone disconnected. Reconnect it and start the conversation again.');}};
    track.onmute=()=>{if(!this.abort.signal.aborted){this.activity('micUnavailable');this.message('Pankti isn’t receiving microphone audio. Check your mic input.');}};
    track.onunmute=()=>{if(!this.abort.signal.aborted)this.message('');};
    this.input=this.context.createAnalyser();
    this.input.fftSize=2048;
    this.source=this.context.createMediaStreamSource(mic);
    this.source.connect(this.input);
    this.output=this.context.createAnalyser();
    this.output.fftSize=this.input.fftSize;
    this.output.connect(this.context.destination);
    this.context.onstatechange=()=>{
      if(this.abort.signal.aborted || this.context.state==='running')return;
      if(!this.playingReplyId){
        this.activity('micUnavailable');this.fail('The browser paused your microphone. Start the conversation to reconnect.');
        return;
      }
      this.mark(this.playingReplyId,'failed');
      this.silence();this.message('Audio playback paused. Tap Play reply to hear your answer.');
      this.listen();
    };
    this.frequencies=new Uint8Array(this.input.frequencyBinCount);
    this.processor=new AudioWorkletNode(this.context,'overview-microphone',{numberOfInputs:2,processorOptions:{vadModule}});
    if (this.speechPort) {
      this.processor.port.postMessage({speechPort:this.speechPort}, [this.speechPort]);
      this.speechPort = null;
    }
    this.source.connect(this.processor,0,0);
    // Input 1 is only a reference for echo rejection. Only input 0 is recorded.
    this.output.connect(this.processor,0,1);
    this.processor.connect(this.context.destination); // The processor outputs silence.
    this.processor.port.onmessage=({data})=>this.handle(data).catch(e=>this.recover(e));
    this.processor.onprocessorerror=()=>{if(!this.abort.signal.aborted){this.activity('micUnavailable');this.fail('Audio capture stopped. Start the conversation to reconnect.');}};
    const language=navigator.language;
    this.openingLanguage=language;
    const turn=this.turn;
    this.pending=new AbortController();
    this.phase('Opening greeting');
    try{
      const greeting=await request('/overview/live/greeting',{body:{language},signal:this.pending.signal});
      if(this.turn!==turn || this.abort.signal.aborted) return;
      this.caption(greeting.text,!greeting.audio,[]);
      if(greeting.audio) await this.play(greeting.audio,turn);
      else this.phase('Listening');
    }catch{
      if(this.turn===turn && !this.abort.signal.aborted) this.phase('Listening');
    }finally{
      if(!this.playing){this.opening=false;this.guardInterruption(!!this.protectReply);}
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
  sendQuestion(){
    if(!this.abort.signal.aborted)this.processor?.port.postMessage({finish:true});
  }
  guardInterruption(enabled){
    if(!this.abort.signal.aborted)this.processor?.port.postMessage({guardInterruption:enabled});
  }
  silence(){
    this.turn++;
    this.pending?.abort();
    this.guardInterruption(false);
    if(this.playing){
      if(this.playingReplyId)this.mark(this.playingReplyId,'interrupted');
      this.playing.onended=null;this.playing.stop();this.playing.disconnect();this.playing=null;this.playingReplyId=null;
    }
    this.protectReply=false;
    this.playbackTailUntil=0;
  }
  holdPlayback(){
    if(!this.playing || this.playing.paused)return;
    this.playing.pause();
    if(this.playingReplyId)this.mark(this.playingReplyId,'pausedForSpeech');
    this.phase('Listening to you');
  }
  releasePlayback(){
    if(!this.capture?.foreground)return;
    this.capture.foreground=false;
    if(!this.playing?.paused)return;
    if(this.playingReplyId)this.mark(this.playingReplyId,'resumedAfterNoise');
    this.phase('Speaking');
    this.playing.resume();
  }
  activity(stage){
    void request('/overview/live/activity',{body:{attempt:this.captureId,stage}}).catch(()=>{});
  }
  mark(id,stage,timing){
    void request('/overview/'+id+'/playback',{body:{stage,...(timing && {timing})}}).catch(()=>{});
  }
  async checkPause(event){
    const pauseAt=performance.now();
    this.firstPauseAt ??= pauseAt;
    const controller=new AbortController();
    this.pauseRequest?.abort();
    this.pauseRequest=controller;
    const capture=this.capture;
    const attempt=this.captureId;
    try{
      if(capture?.report)await capture.report.catch(()=>{});
      if(controller.signal.aborted || this.abort.signal.aborted)return;
      const body=new FormData();
      body.append('audio',wave(event.pcm,event.rate),'question.wav');
      body.append('checkTurn','true');
      body.append('attempt',attempt);
      if(this.previousId)body.append('replyId',this.previousId);
      if(capture?.opening)body.append('language',this.openingLanguage);
      const endpoint=capture ? (capture.opening?'opening-input':'reply-input') : 'turn-input';
      const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(8000)]);
      const heard=await request('/overview/live/'+endpoint,{body,signal});
      if(!controller.signal.aborted){
        this.processor.port.postMessage({id:event.id,decision:heard.decision,heard:{...heard,estimatedSpeechEndAt:pauseAt-(event.quietMs || 0)}});
      }
    }catch{
      if(!controller.signal.aborted && !this.abort.signal.aborted){
        this.releasePlayback();
        this.processor.port.postMessage({id:event.id,decision:'unavailable'});
        if(!capture)this.message('Couldn’t check the pause. Keep speaking or tap Send question.');
      }
    }finally{if(this.pauseRequest===controller)this.pauseRequest=null;}
  }
  async handle(event) {
    if(this.abort.signal.aborted) return;
    if(event.type==='pause')return this.checkPause(event);
    if(event.type==='backgroundDuringPlayback'){this.releasePlayback();return;}
    if(event.type==='continuation'){
      this.releasePlayback();
      if(!this.playing)this.message('Finish your question, or tap Send question.');
      return;
    }
    if(event.type==='foregroundSpeech' && this.capture){
      this.capture.foreground=true;this.holdPlayback();return;
    }
    if(event.type==='discard'){
      this.releasePlayback();
      if(event.hint)this.activity('captureExpired');
      this.pauseRequest?.abort();const wasProtected=Boolean(this.capture);this.capture=null;
      if(!this.opening && !this.protectReply){
        this.message(event.hint || (wasProtected ? '' : 'I couldn’t make out a question. Please ask again.'));this.phase('Listening');
      }
      return;
    }
    if(event.type==='start'){
      this.firstPauseAt=null;
      this.captureId=randomUUID();this.activity('speechDetected');
      const tail=performance.now()<this.playbackTailUntil;
      if(this.opening || this.protectReply || tail){
        // Capture a possible interruption. Energy alone cannot cancel a reply.
        this.capture={opening:this.opening || (tail && !this.previousId), turn:this.turn, report:this.reportPending};
        if(!this.opening && !this.protectReply)this.phase('Listening to you');
        return;
      }
      this.capture=null;
      this.silence();this.message('');this.phase('Listening to you');
      return;
    }
    if(event.type!=='end')return;
    this.pauseRequest?.abort();
    const clip=event.pcm && wave(event.pcm,event.rate);
    const capture=this.capture;
    const attempt=this.captureId;
    let heard=event.heard;
    if(capture && !heard){
      // A shop edit may still be committing. Bind the follow-up to its saved result.
      if(capture.report)await capture.report.catch(()=>{});
      if(!this.current(capture.turn))return;
      const audio=new FormData();
      audio.append('audio',clip,'interruption.wav');
      audio.append('attempt',attempt);
      if(capture.opening)audio.append('language',this.openingLanguage);
      else if(this.previousId)audio.append('replyId',this.previousId);
      try{
        const endpoint=capture.opening?'opening-input':'reply-input';
        heard=await request('/overview/live/'+endpoint,{body:audio,signal:this.abort.signal});
      }catch{
        // An unverified sound must leave the current reply playing.
        if(this.capture===capture){this.releasePlayback();this.capture=null;}
        if(this.current(capture.turn) && !this.opening && !this.protectReply)this.phase('Listening');
        return;
      }
      if(!this.current(capture.turn))return;
      if(!heard.addressed){
        if(this.capture===capture){this.releasePlayback();this.capture=null;}
        if(!this.opening && !this.protectReply)this.phase('Listening');
        return;
      }
    }
    if(this.capture===capture)this.capture=null;
    if(capture){this.opening=false;this.silence();}
    this.replyClock=Number.isFinite(heard?.estimatedSpeechEndAt) ? {
      id:attempt, end:heard.estimatedSpeechEndAt, firstPause:this.firstPauseAt,
    } : null;
    const fields={turnId:attempt,...this.period(),...(this.previousId && {previousId:this.previousId})};
    let body;
    if(heard){
      body={...fields,...(event.splitRead && {splitRead:true}),question:heard.transcript,inputLanguage:heard.inputLanguage,englishGloss:heard.englishGloss};
    }else{
      body=new FormData();
      body.append('audio',clip,'question.wav');
      for(const [key,value] of Object.entries(fields))body.append(key,value);
    }
    const turn=this.turn;
    this.pending=new AbortController();
    this.protectReply=true;this.guardInterruption(true);this.message('');this.phase('Checking your shop',attempt,heard?.transcript);
    try{
      this.reportPending=request('/overview/live/report',{body,signal:this.pending.signal});
      const report=await this.reportPending;
      if(!this.current(turn))return;
      this.reportPending=null;this.previousId=report.id;
      this.voiceId=report.voiceId;this.replyAudio=null;this.replayable(Boolean(this.voiceId));
      this.caption(report.text,!report.voiceId,report.sections || []);
      if(report.menuChanged || report.changed)this.changed();
      if(report.openTab)window.location.hash=report.openTab;
      if(this.voiceId)await this.speakReply(turn);
      else this.listen();
    }catch(error){
      if(this.current(turn)){this.reportPending=null;this.recover(error);}
    }
  }
  current(turn){return this.turn===turn && !this.abort.signal.aborted;}
  listen(){
    this.protectReply=false;this.guardInterruption(false);this.phase('Listening');
  }
  async replay(){
    if(this.abort.signal.aborted || !this.voiceId || this.protectReply || this.playing)return;
    // A button press can also restore an audio context suspended by the browser.
    this.silence();
    const turn=this.turn;
    this.pending=new AbortController();
    this.protectReply=true;this.guardInterruption(true);this.message('');this.phase('Preparing voice');
    try{await this.context.resume();if(this.current(turn))await this.speakReply(turn);}
    catch(error){if(this.current(turn))this.recover(error);}
  }
  async speakReply(turn){
    const id=this.voiceId;
    this.phase('Preparing voice');
    try{
      if(this.replyAudio){await this.play(this.replyAudio,turn,id);return;}
      const response=await fetch('/api/overview/'+id+'/speech',{
        method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({stream:true}),signal:this.pending.signal,
      });
      if(!response.ok)throw Error('Speech unavailable.');
      if(!this.current(turn))return;
      if(response.headers.get('Content-Type')?.startsWith('audio/pcm')){
        const player=new StreamedReply(this.context,this.output);
        const reader=response.body.getReader();
        try{
          while(this.current(turn)){
            const {done,value}=await reader.read();
            if(!this.current(turn))return;
            if(done){this.replyAudio=player.finish();return;}
            if(this.context.state!=='running')throw Error('Audio playback paused.');
            if(player.append(value) && player!==this.playing)this.trackPlayback(player,id);
          }
        }finally{void reader.cancel().catch(()=>{});reader.releaseLock();}
      }else{
        const {audio}=await response.json();
        await this.play(audio,turn,id);
        if(this.current(turn))this.replyAudio=audio;
      }
    }catch(error){
      if(!this.current(turn))return;
      if(this.playing){this.playing.onended=null;this.playing.stop();this.playing.disconnect();this.playing=null;this.playingReplyId=null;}
      this.replyClock=null;this.mark(id,'failed');
      this.message('Your answer is saved. Tap Play reply to hear it.');
      this.listen();
    }
  }
  async play(audio,turn,id){
    const buffer=audio instanceof AudioBuffer ? audio : await this.context.decodeAudioData(Uint8Array.from(atob(audio),c=>c.charCodeAt(0)).buffer);
    if(!this.current(turn))return;
    if(this.context.state!=='running')throw Error('Audio playback paused.');
    const player=new StreamedReply(this.context,this.output);
    player.complete=true;player.enqueue(buffer);
    this.trackPlayback(player,id);
  }
  trackPlayback(source,id){
    source.onended=()=>{
      source.disconnect();
      if(source!==this.playing)return;
      if(id)this.mark(id,'finished');
      this.playing=null;this.playingReplyId=null;
      this.playbackTailUntil=performance.now()+320;
      this.opening=false;this.listen();
    };
    this.playing=source;this.playingReplyId=id;
    if(id){
      let timing;
      if(this.replyClock?.id===id){
        const now=performance.now();
        timing={speechEndToPlaybackMs:Math.round(now-this.replyClock.end),
          firstPauseToPlaybackMs:Math.round(now-this.replyClock.firstPause)};
        this.replyClock=null;
      }
      this.mark(id,'started',timing);
    }
    this.guardInterruption(true);this.phase('Speaking');
    if(this.capture?.foreground)this.holdPlayback();
  }
  recover(e){if(!this.abort.signal.aborted && e.name!=='AbortError'){this.message(e.message);this.listen();}}
  fail(text){this.close();this.message(text);this.phase('Idle');}
  close(){
    this.pauseRequest?.abort();this.abort.abort();this.silence();
    this.speechWorker?.terminate();this.speechPort?.close();
    this.processor?.port.close();this.processor?.disconnect();this.source?.disconnect();this.mic?.getTracks().forEach(t=>t.stop());
    if(this.context && this.context.state!=='closed') void this.context.close();
  }
}
