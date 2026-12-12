import React, { useEffect, useState } from 'react';
import './forecast-motion.css';

export async function refreshChronos(query, signal, progress) {
  const response = await fetch('/api/prep/refresh?' + query, {
    method:'POST', headers:{Accept:'application/x-ndjson'}, signal,
  });
  if (!response.ok) {
    const error = await response.json().catch(()=>({}));
    throw Object.assign(new Error(error.error || 'Could not start the forecast.'), {status:response.status});
  }
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = '';
  try {
    while (true) {
      const {done,value} = await reader.read();
      if (done) throw new Error('The connection closed before the forecast was confirmed. Refresh to reconnect.');
      buffer += value;
      let end;
      while ((end = buffer.indexOf('\n')) >= 0) {
        const event = JSON.parse(buffer.slice(0,end));
        buffer = buffer.slice(end+1);
        if (event.type === 'error') throw new Error(event.message);
        if (event.type === 'progress') progress(event);
        if (event.type === 'result') return event.record;
      }
    }
  } finally { reader.releaseLock(); }
}

const titles = {
  connecting:'Starting the forecast',
  sales:'Reading the sales slips',
  context:'Checking local conditions',
  model:'Forecasting the menu',
  saving:'Filing the prep sheet',
  ready:'Your prep sheet is ready',
};
const weekday = new Intl.DateTimeFormat('en-IN',{weekday:'short',timeZone:'UTC'});
const month = new Intl.DateTimeFormat('en-IN',{month:'short',timeZone:'UTC'});

function TicketDeck({firstService}) {
  return <div className="ticket-deck" aria-hidden="true">{Array.from({length:7},(_,i)=>{
    const date = firstService && new Date(Date.parse(firstService) + i*86400000);
    return <div key={i} className="motion-slip" style={{'--index':i,'--offset':i-3,'--lift':Math.abs(i-3)}}>
      <div className="slip-face">
        <div className="slip-datestamp"><b>{date && weekday.format(date)}</b><i/></div>
        <strong>{date?.getUTCDate()}</strong><small>{date && month.format(date)}</small>
        <div className="slip-ruling"><i/><i/><i/></div>
      </div>
    </div>;
  })}</div>;
}

export function ForecastRun({events, running}) {
  const last = events.at(-1);
  const stage = events.findLast(event=>event.stage)?.stage ?? 'connecting';
  const firstService = events.find(event=>event.firstService)?.firstService;
  const serviceDays = events.find(event=>event.serviceDays)?.serviceDays;
  const dishes = events.find(event=>event.dishes)?.dishes;
  // Let the finished composition settle without delaying access to the new plan.
  const [settled,setSettled] = useState(null);
  useEffect(()=>{
    if (stage !== 'ready') return;
    const timer = setTimeout(()=>setSettled(last),1800);
    return ()=>clearTimeout(timer);
  },[stage,last]);
  if (!running && !events.length) return null;
  const showFilm = running || (stage==='ready' && settled!==last);
  const description = stage === 'model' && serviceDays && !dishes
    ? 'Chronos-2 is working from '+serviceDays+' service days of dish sales.'
    : stage === 'ready' && dishes ? dishes+' dishes forecast for the next seven days.'
    : last?.message ?? 'Opening the forecast request…';
  return <section className="forecast-motion" aria-label="Forecast activity">
    {showFilm && <div className="forecast-film" data-stage={stage}>
      <div className="film-copy" role="status" aria-live="polite" aria-atomic="true">
        <h2 key={stage}>{titles[stage]}</h2><p>{description}</p>
      </div>
      <TicketDeck firstService={firstService}/>
    </div>}
    {events.length>0 && <details className="forecast-run-log"><summary>Forecast activity</summary>
      <ol>{events.map((event,i)=><li key={i}>{event.message}</li>)}</ol>
    </details>}
  </section>;
}
