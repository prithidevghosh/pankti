// Schedule the provider's signed 16-bit, little-endian mono PCM on the same
// output bus used by the echo reference and the conversation visualizer.
export class StreamedReply {
  constructor(context,output){
    this.context=context;
    this.output=output;
    this.sources=new Set();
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
    const source=this.context.createBufferSource();
    source.buffer=block;source.connect(this.output);this.sources.add(source);
    source.onended=()=>{
      source.disconnect();this.sources.delete(source);
      if(this.complete && !this.sources.size)this.onended?.();
    };
    const at=Math.max(this.context.currentTime+.012,this.until);
    source.start(at);this.until=at+block.duration;
    return true;
  }
  finish(){
    if(!this.blocks.length || this.oddByte!==null)throw Error('Incomplete voice stream.');
    const count=this.blocks.reduce((sum,samples)=>sum+samples.length,0);
    const buffer=this.context.createBuffer(1,count,24000);
    let offset=0;
    for(const block of this.blocks){buffer.copyToChannel(block,0,offset);offset+=block.length;}
    this.blocks=[];this.complete=true;
    if(!this.sources.size)this.onended?.();
    return buffer;
  }
  stop(){
    for(const source of this.sources){source.onended=null;source.stop();}
  }
  disconnect(){
    for(const source of this.sources)source.disconnect();
    this.sources.clear();
  }
}
