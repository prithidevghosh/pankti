import React,{useEffect,useRef} from 'react';

const bandCount=36;
const teal='#397a79', brass='#b57932';

function servingBowl(ctx) {
  ctx.save();
  ctx.rotate(-.055);
  ctx.fillStyle='#233d51';
  ctx.beginPath();
  ctx.moveTo(-65,28);
  ctx.bezierCurveTo(-61,49,-46,64,-20,70);
  ctx.quadraticCurveTo(0,77,23,69);
  ctx.bezierCurveTo(49,63,62,45,65,28);
  ctx.closePath();ctx.fill();
  // Fine cuts follow the curve of the printed bowl.
  ctx.save();ctx.clip();ctx.strokeStyle='#70909a';ctx.lineWidth=1.3;
  for(let x=-68;x<64;x+=7){
    ctx.beginPath();ctx.moveTo(x,37);ctx.quadraticCurveTo(x+2,54,x+12,64);ctx.stroke();
  }
  ctx.restore();
  ctx.fillStyle='#f6dbab';ctx.strokeStyle='#233d51';ctx.lineWidth=2.8;
  ctx.beginPath();ctx.ellipse(0,28,64,9,0,0,Math.PI*2);ctx.fill();ctx.stroke();
  ctx.strokeStyle='#aa733e';ctx.lineWidth=1.2;
  ctx.beginPath();ctx.moveTo(-51,28);ctx.bezierCurveTo(-23,22,24,23,47,27);ctx.stroke();
  ctx.strokeStyle='#233d51';ctx.lineWidth=3;ctx.lineCap='round';
  ctx.beginPath();ctx.moveTo(-18,75);ctx.quadraticCurveTo(0,79,21,75);ctx.stroke();
  ctx.restore();
}

function steam(ctx,bands,side,ink) {
  // Low bands lift the base. Higher bands open the curl nearer its tip.
  let energy=0;
  for(const level of bands) energy+=level;
  energy/=bands.length;
  const edges=[];
  for(let i=0;i<bands.length;i++){
    const t=i/(bands.length-1);
    const level=(bands[Math.max(0,i-1)]+2*bands[i]+bands[Math.min(bands.length-1,i+1)])/4;
    const turn=side<0 ? -.55 : .5;
    const wave=Math.sin(t*6.1+turn)-Math.sin(turn);
    const x=side*(9+13*t+energy*t*14)+wave*(16+level*12)+t*t*18;
    const y=22-(side<0 ? 107 : 85)*t-(energy*16+level*6)*t;
    const taper=Math.sin(Math.PI*t)**.7;
    const half=taper*(3.9+4.2*Math.sin(4.7*t+turn)**2+level*3.5);
    edges.push([x-half,y,x+half]);
  }
  ctx.fillStyle=ink;ctx.beginPath();
  for(const [i,[left,y]] of edges.entries()){
    if(i===0) ctx.moveTo(left,y); else ctx.lineTo(left,y);
  }
  for(let i=edges.length-1;i>=0;i--)ctx.lineTo(edges[i][2],edges[i][1]);
  ctx.closePath();ctx.fill();
  // An open hairline separates each ribbon into two strands near the curl.
  ctx.strokeStyle='#faf3e5';ctx.lineWidth=1.3;ctx.beginPath();
  for(let i=5;i<edges.length-4;i++){
    const [left,y,right]=edges[i], x=left+(right-left)*.32;
    if(i===5)ctx.moveTo(x,y);else ctx.lineTo(x,y);
  }
  ctx.stroke();
}

export function VoiceSteam({phase,call}){
  const canvas=useRef(null);
  const checking=phase==='Checking your shop';
  const animate=phase!=='Idle' && !checking;
  useEffect(()=>{
    const el=canvas.current,ctx=el.getContext('2d');
    if(!ctx)return;
    const user=new Float32Array(bandCount),pankti=new Float32Array(bandCount);
    const mic=new Float32Array(bandCount),reply=new Float32Array(bandCount);
    const reduce=matchMedia('(prefers-reduced-motion: reduce)');
    let frame,last=-100;
    function paint(){
      const {width,height}=el,scale=Math.min(width/164,height/198);
      ctx.setTransform(1,0,0,1,0,0);ctx.clearRect(0,0,width,height);
      ctx.setTransform(scale,0,0,scale,width/2,height/2);
      if(!checking){
        if(animate && !reduce.matches){
          call.current?.readVoiceBands(mic,reply);
          // Ink follows the envelope of each voice; individual FFT spikes would
          // make the edges twitch. This smoothing affects only the painted mark.
          for(let i=0;i<bandCount;i++){
            user[i]+=(mic[i]-user[i])*(mic[i]>user[i] ? .38 : .16);
            pankti[i]+=(reply[i]-pankti[i])*(reply[i]>pankti[i] ? .38 : .16);
          }
        }
        else {user.fill(0);pankti.fill(0);}
        steam(ctx,user,-1,teal);steam(ctx,pankti,1,brass);
      }
      servingBowl(ctx);
    }
    function resize(){
      const density=Math.min(devicePixelRatio,2);
      el.width=Math.max(1,Math.round(el.clientWidth*density));
      el.height=Math.max(1,Math.round(el.clientHeight*density));
      paint();
    }
    function tick(time){
      if(time-last>=32){paint();last=time;}
      frame=requestAnimationFrame(tick);
    }
    function sync(){
      cancelAnimationFrame(frame);paint();
      if(animate && !reduce.matches && !document.hidden)frame=requestAnimationFrame(tick);
    }
    const observer=new ResizeObserver(resize);
    observer.observe(el);resize();sync();
    reduce.addEventListener('change',sync);document.addEventListener('visibilitychange',sync);
    return ()=>{cancelAnimationFrame(frame);observer.disconnect();reduce.removeEventListener('change',sync);document.removeEventListener('visibilitychange',sync);};
  },[animate,checking,call]);
  return <canvas className="voice-steam" ref={canvas} aria-hidden="true"/>;
}
