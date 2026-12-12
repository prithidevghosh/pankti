import React, { useState } from 'react';
import { Banknote, Scale } from 'lucide-react';
import './prep-savings.css';

const rupees = new Intl.NumberFormat('en-IN', {style:'currency',currency:'INR',signDisplay:'exceptZero',maximumFractionDigits:0});
const weight = new Intl.NumberFormat('en-IN', {signDisplay:'exceptZero',maximumFractionDigits:1});
const short = new Intl.DateTimeFormat('en-IN',{day:'numeric',month:'short',timeZone:'UTC'});
const weekday = new Intl.DateTimeFormat('en-IN',{weekday:'short',timeZone:'UTC'});
const metrics = [
  {key:'netPaise', name:'Net money saved', icon:Banknote, format:n=>rupees.format(n/100)},
  {key:'kg', name:'Food waste avoided', icon:Scale, format:n=>weight.format(n)+' kg'},
];

function SavingsChart({metric, points, selected, outlets, highlight, onHighlight}) {
  const values = points.map(item=>item[metric.key]);
  const defined = values.filter(Number.isFinite);
  if (!defined.length) return null;
  const active = highlight ?? selected;
  const lo = Math.min(0,...defined), hi = Math.max(0,...defined);
  // Both gains and losses are drawn against the same zero line, including all-zero weeks.
  const y = n => 88 - 74 * (n-lo)/(hi-lo || 1);
  const x = i => (i+.5) * 420/points.length;
  const segments = [];
  for (const [i,value] of values.entries()) {
    if (!Number.isFinite(value)) continue;
    if (!i || !Number.isFinite(values[i-1])) segments.push([]);
    segments.at(-1).push([x(i),y(value)]);
  }
  const value = active == null ? defined.reduce((sum, amount) => sum + amount, 0) : values[active];
  const Icon = metric.icon;
  return <figure className={'saving-graph '+metric.key}>
    <figcaption><Icon size={18} aria-hidden="true"/><span>{metric.name}</span></figcaption>
    <strong className="saving-number" aria-live="polite">{Number.isFinite(value) ? metric.format(value) : '—'}</strong>
    <div className="saving-plot" role="group" aria-label={metric.name+' by '+(outlets?'outlet':'service date')}>
      <div className="saving-drawing"><svg viewBox="0 0 420 100" preserveAspectRatio="none" aria-hidden="true">
        <line className="saving-grid" x1="0" x2="420" y1={hi===0?88:14} y2={hi===0?88:14}/>
        <line className="saving-zero" x1="0" x2="420" y1={y(0)} y2={y(0)}/>
        {outlets ? values.map((v,i)=>Number.isFinite(v) && <rect key={i}
          className={'saving-bar'+(active===i?' active':'')} x={x(i)-19} width="38"
          y={Math.min(y(v),y(0))} height={Math.max(1,Math.abs(y(v)-y(0)))} rx="3"/>) :
          segments.map((segment,index)=>{
            const path=segment.map(([px,py],i)=>(i?'L':'M')+px+' '+py).join(' ');
            return <g key={index}><path className="saving-area" d={path+' L'+segment.at(-1)[0]+' '+y(0)+' L'+segment[0][0]+' '+y(0)+' Z'}/>
              <path className="saving-line" d={path}/></g>;
          })}
        {!outlets && values.map((v,i)=>Number.isFinite(v) && <circle key={i} cx={x(i)} cy={y(v)} r={active===i?5:3} className="saving-point"/>)}
      </svg>
      <span className="saving-axis-zero" aria-hidden="true" style={{top:y(0)+'%'}}>0</span></div>
      <div className="saving-targets" onMouseLeave={()=>onHighlight(null)}>
        {points.map((p,i)=><button type="button" key={p.label} disabled={!Number.isFinite(values[i])}
          className={active===i?'active':''} aria-label={p.label+', '+metric.name+' '+(Number.isFinite(values[i])?metric.format(values[i]):'unavailable')}
          onMouseEnter={()=>onHighlight(i)} onFocus={()=>onHighlight(i)} onBlur={()=>onHighlight(null)}
          onClick={()=>onHighlight(i)}><span>{p.shortLabel}</span></button>)}
      </div>
    </div>
  </figure>;
}

export function PrepSavings({savings, date}) {
  const [scope,setScope] = useState('week');
  const [highlight,setHighlight] = useState(null);
  const weekly = (savings?.week ?? (savings?.estimate ? [{date,estimate:savings.estimate}] : [])).map(day=>({
    ...day.estimate, date:day.date, label:short.format(new Date(day.date)),shortLabel:weekday.format(new Date(day.date)),
  }));
  const hasWeek = weekly.some(p=>Number.isFinite(p.kg) || Number.isFinite(p.netPaise));
  const benchmark = savings?.benchmark;
  const hasOutlets = benchmark?.outlets?.some(p=>Number.isFinite(p.netPaise) || Number.isFinite(p.kg));
  if (!hasWeek && !hasOutlets) return null;
  const outlets = hasOutlets && (scope==='outlets' || !hasWeek);
  const points = outlets ? benchmark.outlets.map(o=>({...o,label:o.outlet,
    shortLabel:o.outlet.replace('Greater Kailash 2 (GK2)','GK 2').replace('DLF Phase 1','DLF 1')})) : weekly;
  const selected = outlets ? null : points.findIndex(p=>p.date===date);
  const focused = highlight == null ? null : points[highlight];
  const caption = focused?.label ?? (outlets ? 'All five outlets' : short.format(new Date(date)));
  return <section className="prep-savings" aria-labelledby="savings-heading">
    <header className="saving-head"><h2 id="savings-heading">Estimated savings</h2>
      {hasWeek && hasOutlets && <div className="saving-switch" role="group" aria-label="Savings view">
        {[['week','Service week'],['outlets','By outlet']].map(([id,label])=><button key={id} type="button" aria-pressed={scope===id}
          onClick={()=>{setScope(id);setHighlight(null);}}>{label}</button>)}
      </div>}
    </header>
    <p className="saving-caption">{caption}{outlets
      ? ' · '+(focused ? focused.serviceDates.length : benchmark.outlets.reduce((sum, outlet) => sum + outlet.serviceDates.length, 0))+' services through '+short.format(new Date(focused ? focused.serviceDates.at(-1) : benchmark.through))
      : ' · Compared with usual prep'}</p>
    <div className="saving-graphs">{metrics.map(metric=><SavingsChart key={metric.key} metric={metric} points={points} selected={selected}
      outlets={outlets} highlight={highlight} onHighlight={setHighlight}/>)}</div>
  </section>;
}
