import React, {useEffect, useRef} from 'react';

const tau = Math.PI * 2;
const bandCount = 36;

// The centre is a flat, two-colour rosette drawn like a woven kolam.
function printCentre(ctx) {
  for (const [rotation, ink, petalCount] of [[0,'#c58c47',8],[Math.PI/8,'#284869',8]]) {
    ctx.save();
    ctx.rotate(rotation);
    ctx.fillStyle=ink;
    for (let petal=0;petal<petalCount;petal++) {
      ctx.rotate(tau/petalCount);
      ctx.beginPath();
      ctx.moveTo(2,-5);
      ctx.bezierCurveTo(8,-14,29,-18,46,-4);
      ctx.bezierCurveTo(36,9,17,15,4,5);
      ctx.bezierCurveTo(19,10,31,4,37,-3);
      ctx.bezierCurveTo(24,-10,14,-8,2,-5);
      ctx.fill();
    }
    ctx.restore();
  }
  ctx.fillStyle='#a9672f';
  ctx.beginPath();
  ctx.arc(0,0,4,0,tau);
  ctx.fill();
}

function soundRing(ctx, bands, radius, reach, ink) {
  ctx.beginPath();
  // Mirror the spectrum around the dial. Voice lows sit at the bottom.
  for (let i=0;i<=160;i++) {
    const angle=tau*i/160;
    const position=(1-Math.cos(angle))*.5*(bands.length-1);
    const index=Math.floor(position), fraction=position-index;
    const strength=bands[index]*(1-fraction)+bands[Math.min(index+1,bands.length-1)]*fraction;
    const r=radius+strength*reach;
    const x=-Math.sin(angle)*r, y=Math.cos(angle)*r;
    if(i===0)ctx.moveTo(x,y);else ctx.lineTo(x,y);
  }
  ctx.closePath();
  ctx.strokeStyle=ink;
  ctx.lineWidth=1.65;
  ctx.stroke();
}

// Fine echoes taper into the page on either side of the printed centre.
function printEchoes(ctx, halfWidth) {
  const wash=ctx.createLinearGradient(-halfWidth,0,halfWidth,0);
  wash.addColorStop(0,'#516f7c00');
  wash.addColorStop(.27,'#516f7c48');
  wash.addColorStop(.67,'#516f7c52');
  wash.addColorStop(1,'#516f7c00');
  ctx.strokeStyle=wash;
  ctx.lineWidth=.9;
  for(let i=0;i<6;i++){
    ctx.beginPath();
    ctx.moveTo(-halfWidth,18+i*2.1);
    ctx.bezierCurveTo(-115,33+i*2,-107,51+i*3,-82,43+i*2.2);
    ctx.moveTo(72+i*.9,-54-i*2);
    ctx.bezierCurveTo(104,-27-i*4,119,-4-i*5,halfWidth, -34-i*2);
    ctx.stroke();
  }
}

export function ConversationOrb({phase,call}) {
  const canvas=useRef(null);
  const active=phase!=='Idle';
  useEffect(()=>{
    const el=canvas.current, ctx=el.getContext('2d');
    if(!ctx)return;
    const user=new Float32Array(bandCount), pankti=new Float32Array(bandCount);
    const reduce=matchMedia('(prefers-reduced-motion: reduce)');
    let frame,last=-100;
    function draw() {
      const density=Math.min(devicePixelRatio,2);
      const width=Math.max(1,Math.round(el.clientWidth*density));
      const height=Math.max(1,Math.round(el.clientHeight*density));
      if(el.width!==width || el.height!==height){el.width=width;el.height=height;}
      const scale=height/220, halfWidth=width/(2*scale);
      ctx.setTransform(scale,0,0,scale,width/2,height/2);
      ctx.clearRect(-halfWidth,-110,2*halfWidth,220);
      if(halfWidth>135)printEchoes(ctx,halfWidth);
      if(active && !reduce.matches)call.current?.readVoiceBands(user,pankti);
      else {user.fill(0);pankti.fill(0);}
      ctx.strokeStyle='#49677766';
      for(let i=0;i<96;i++) {
        if(i%48>=32)continue;
        const a=tau*i/96+.18;
        const r=i%8===0?94:97;
        ctx.beginPath();ctx.moveTo(Math.cos(a)*r,Math.sin(a)*r);
        ctx.lineTo(Math.cos(a)*99,Math.sin(a)*99);ctx.lineWidth=i%8===0?1.6:.8;ctx.stroke();
      }
      soundRing(ctx,user,79,14,'#397a79');
      soundRing(ctx,pankti,65,12,'#b57932');
      printCentre(ctx);
    }
    function animate(time){
      if(!document.hidden && time-last>=32){draw();last=time;}
      frame=requestAnimationFrame(animate);
    }
    function sync(){
      cancelAnimationFrame(frame);draw();
      if(active && !reduce.matches && !document.hidden)frame=requestAnimationFrame(animate);
    }
    const observer=new ResizeObserver(draw);
    observer.observe(el);reduce.addEventListener('change',sync);
    document.addEventListener('visibilitychange',sync);sync();
    return ()=>{cancelAnimationFrame(frame);observer.disconnect();reduce.removeEventListener('change',sync);document.removeEventListener('visibilitychange',sync);};
  },[active,call]);
  return <canvas className="conversation-orb" ref={canvas} aria-hidden="true"/>;
}
