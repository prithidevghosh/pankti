// Schedule the provider's signed 16-bit, little-endian mono PCM on the same
// output bus used by the echo reference and the conversation visualizer.
export class StreamedReply {
  constructor(context,output){
    this.context=context;
    this.output=output;
    this.segments=new Set();
    this.blocks=[];
    this.until=0;
    this.oddByte=null;
  }
  append(bytes){
    if(this.oddByte!==null){
      const joined=new Uint8Array(bytes.length+1);
      joined[0]=this.oddByte;joined.set(bytes,1);bytes=joined;
    }
    this.oddByte=bytes.length%2 ? bytes[bytes.length-1] : null;
    const count=Math.floor(bytes.length/2);
    if(!count)return false;
    const block=this.context.createBuffer(1,count,24000);
    const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
    const samples=block.getChannelData(0);
    for(let i=0;i<count;i++)samples[i]=view.getInt16(i*2,true)/32768;
    this.blocks.push(samples);
    this.enqueue(block);
    return true;
  }
  enqueue(buffer){
    const part={buffer,offset:0};
    this.segments.add(part);
    if(!this.paused)this.schedule(part);
  }
  schedule(part){
    const source=this.context.createBufferSource();
    source.buffer=part.buffer;
    source.connect(this.output);
    part.source=source;
    part.at=Math.max(this.context.currentTime+.012,this.until);
    source.onended=()=>{
      source.disconnect();
      this.segments.delete(part);
      if(this.complete && !this.segments.size)this.onended?.();
    };
    source.start(part.at,part.offset);
    this.until=part.at+part.buffer.duration-part.offset;
  }
  pause(){
    if(this.paused)return;
    this.paused=true;
    const now=this.context.currentTime;
    for(const part of this.segments){
      part.offset+=Math.max(0,now-part.at);
      this.release(part);
      if(part.offset>=part.buffer.duration)this.segments.delete(part);
    }
  }
  resume(){
    if(!this.paused)return;
    this.paused=false;
    this.until=0;
    for(const part of this.segments)this.schedule(part);
    if(this.complete && !this.segments.size)this.onended?.();
  }
  release(part){
    if(!part.source)return;
    part.source.onended=null;part.source.stop();part.source.disconnect();part.source=null;
  }
  finish(){
    if(!this.blocks.length || this.oddByte!==null)throw Error('Incomplete voice stream.');
    const count=this.blocks.reduce((sum,samples)=>sum+samples.length,0);
    const buffer=this.context.createBuffer(1,count,24000);
    let offset=0;
    for(const block of this.blocks){buffer.copyToChannel(block,0,offset);offset+=block.length;}
    this.blocks=[];this.complete=true;
    if(!this.paused && !this.segments.size)this.onended?.();
    return buffer;
  }
  stop(){
    for(const part of this.segments)this.release(part);
    this.segments.clear();
  }
  disconnect(){
    for(const part of this.segments)part.source?.disconnect();
  }
}
