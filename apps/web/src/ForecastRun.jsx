import React, { useEffect, useState } from 'react';
import { CalendarDays, ChevronLeft, ChevronRight, CloudSun } from 'lucide-react';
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

const format = options => new Intl.DateTimeFormat('en-IN',{...options,timeZone:'UTC'});
const monthYear = format({month:'long',year:'numeric'});
const shortDate = format({day:'numeric',month:'short',year:'numeric'});
const weekday = format({weekday:'short'});
const serviceDate = format({weekday:'long',day:'numeric',month:'long'});
const stageTitles = {
  connecting:'Starting the forecast', sales:'Reading dish sales', context:'Checking local conditions',
  model:'Forecasting the week', saving:'Saving the prep sheet', ready:'Your prep sheet is ready',
};

function SalesCalendar({dates,running}) {
  const months = [...new Set(dates.map(date=>date.slice(0,7)))];
  const [page,setPage] = useState(0);
  const [manual,setManual] = useState(false);
  useEffect(()=>{
    if (!running || manual || page >= months.length-1 || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const timer = setTimeout(()=>setPage(index=>index+1),1100);
    return ()=>clearTimeout(timer);
  },[page,months.length,running,manual]);
  const key = months[page];
  const first = new Date(key+'-01T00:00:00Z');
  const count = new Date(Date.UTC(first.getUTCFullYear(),first.getUTCMonth()+1,0)).getUTCDate();
  const recorded = new Set(dates);
  function turn(to) {setManual(true);setPage(to);}
  return <div className="film-history">
    <div className="film-section-label"><i aria-hidden="true"/>{dates.length} sales dates read</div>
    <p className="film-period">{shortDate.format(new Date(dates[0]))} – {shortDate.format(new Date(dates.at(-1)))}</p>
    <div className="sales-leaf" onFocusCapture={()=>setManual(true)}>
      <div className="leaf-heading">
        <strong>{monthYear.format(first)}</strong>
        <div><button type="button" aria-label="Previous sales month" disabled={!page} onClick={()=>turn(page-1)}><ChevronLeft size={15}/></button>
          <button type="button" aria-label="Next sales month" disabled={page===months.length-1} onClick={()=>turn(page+1)}><ChevronRight size={15}/></button></div>
      </div>
      <div key={key} className="leaf-grid" aria-label={'Sales dates in '+monthYear.format(first)}>
        {['M','T','W','T','F','S','S'].map((v,i)=><small key={i}>{v}</small>)}
        {Array.from({length:count},(_,i)=>{
          const day=key+'-'+String(i+1).padStart(2,'0');
          const read=recorded.has(day);
          return <span key={day} data-read={read} aria-label={day+(read?', sales read':', no sales record')}
            style={i===0?{gridColumnStart:1+(first.getUTCDay()+6)%7}:undefined}>{i+1}</span>;
        })}
      </div>
      <small className="leaf-key">Underlined dates have sales records</small>
    </div>
  </div>;
}

function ServiceWeek({days,selectedDate}) {
  const [picked,setPicked] = useState(null);
  const day = days.find(d=>d.date===(picked ?? selectedDate)) ?? days[0];
  const when = new Date(day.date);
  const weekend = [0,6].includes(when.getUTCDay());
  const weather = day.weather;
  const readings = [];
  if (Number.isFinite(weather?.temperatureC)) readings.push(weather.temperatureC+' °C');
  if (Number.isFinite(weather?.rainMm)) readings.push(weather.rainMm+' mm rain');
  if (Number.isFinite(weather?.rainProbability)) readings.push(Math.round(weather.rainProbability*100)+'% rain chance');
  return <div className="film-week">
    <div className="film-section-label">Forecast inputs by date</div>
    <div className="film-days" role="group" aria-label="Inspect a forecast date">
      {days.map(({date},i)=>{
        const d = new Date(date);
        return <button type="button" key={date} aria-pressed={date===day.date} aria-label={serviceDate.format(d)}
          style={{'--day':i}} onClick={()=>setPicked(date)}>
          <small>{weekday.format(d)}</small><b>{d.getUTCDate()}</b>
        </button>;
      })}
    </div>
    <div key={day.date} className="film-factors">
      <div className="factor-date">{serviceDate.format(when)}<span>{weekend?'Weekend':'Weekday'}</span></div>
      <div className="factor-row"><CloudSun aria-hidden="true"/><strong>Weather</strong><span>{readings.join(' · ') || 'Unavailable for this service'}</span></div>
      <div className="factor-row"><CalendarDays aria-hidden="true"/><strong>Holidays</strong><span>{day.holidays===null?'Calendar unavailable':day.holidays.join(', ') || 'No listed holiday'}</span></div>
    </div>
  </div>;
}

export function ForecastRun({events,running,selectedDate}) {
  const last = events.at(-1);
  const stage = events.findLast(event=>event.stage)?.stage ?? 'connecting';
  const dates = events.find(event=>event.salesDates)?.salesDates;
  const days = events.find(event=>event.forecastDates)?.forecastDates;
  const dishes = events.find(event=>event.dishes)?.dishes;
  const [settled,setSettled] = useState(null);
  useEffect(()=>{
    if (stage!=='ready') return;
    const timer=setTimeout(()=>setSettled(last),3000);
    return ()=>clearTimeout(timer);
  },[stage,last]);
  if (!running && (stage!=='ready' || settled===last)) return null;
  return <section className="forecast-film" data-stage={stage} aria-label="Live forecast">
    <header className="film-heading" role="status" aria-live="polite">
      <h2 key={stage}>{stageTitles[stage]}</h2>
      <span>{stage==='ready' && dishes ? dishes+' dishes forecast' : stage==='model' ? 'Chronos-2' : null}</span>
    </header>
    <div className="film-spread">
      {dates?.length>0 && <SalesCalendar dates={dates} running={running}/>}
      {days?.length>0 ? <ServiceWeek days={days} selectedDate={selectedDate}/> :
        <p className="film-wait">{last?.message ?? 'Opening the forecast request…'}</p>}
    </div>
  </section>;
}
