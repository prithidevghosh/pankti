import React, {useEffect, useRef} from 'react';

const tau = Math.PI * 2;
const bandCount = 36;

// The centre is a flat, two-colour rosette drawn like a woven kolam.
function printCentre(ctx) {
  for (const [rotation, ink, petalCount] of [[0,'#ecb569',8],[Math.PI/8,'#f8e9c9',8]]) {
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
  ctx.fillStyle='#e8ae66';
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
      const pixels=Math.max(1,Math.round(el.clientWidth*Math.min(devicePixelRatio,2)));
      if(el.width!==pixels || el.height!==pixels){el.width=pixels;el.height=pixels;}
      ctx.setTransform(pixels/220,0,0,pixels/220,pixels/2,pixels/2);
      ctx.clearRect(-110,-110,220,220);
      if(active && !reduce.matches)call.current?.readVoiceBands(user,pankti);
      else {user.fill(0);pankti.fill(0);}
      ctx.strokeStyle='#e1ca9e80';
      for(let i=0;i<96;i++) {
        const a=tau*i/96;
        const r=i%8===0?94:97;
        ctx.beginPath();ctx.moveTo(Math.cos(a)*r,Math.sin(a)*r);
        ctx.lineTo(Math.cos(a)*99,Math.sin(a)*99);ctx.lineWidth=i%8===0?1.6:.8;ctx.stroke();
      }
      soundRing(ctx,user,79,14,'#91cecc');
      soundRing(ctx,pankti,65,12,'#edbb72');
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
