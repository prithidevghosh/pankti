import React from 'react';
import { AudioLines } from 'lucide-react';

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
        if (event.type === 'progress') progress(event.message);
        if (event.type === 'result') return event.record;
      }
    }
  } finally { reader.releaseLock(); }
}

export function ForecastRun({events, running}) {
  if (!running && !events.length) return null;
  const trail = <ol>{events.map((message,i)=><li key={i}>{message}</li>)}</ol>;
  return running ? <section className="forecast-run" aria-label="Live forecast progress">
    <header><AudioLines aria-hidden="true"/><h2>Building your prep forecast</h2></header>
    <div role="log" aria-live="polite" aria-relevant="additions">{trail}</div>
  </section> : <details className="forecast-run-log"><summary>Forecast activity</summary>{trail}</details>;
}
