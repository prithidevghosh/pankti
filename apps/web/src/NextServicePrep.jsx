import { ForecastRun, refreshChronos } from './ForecastRun.jsx';
import { ShopWeather } from './ShopWeather.jsx';
import { usePageWheel } from './usePageWheel.js';
import { PrepSavings } from './PrepSavings.jsx';
import { createPortal } from 'react-dom';
import { ForecastInputs } from './DemandChart.jsx';
import React, { useEffect, useRef, useState } from 'react';
import { asRupees, request } from './api.js';
import { formatDate, formatUnits, Scorecard } from './PrepFacts.jsx';

import { ChartNoAxesColumn, Check, ChevronLeft, ChevronRight, IndianRupee, Printer, RefreshCw, Undo2, ChevronDown, Minus, NotebookPen, SlidersHorizontal } from 'lucide-react';
import { dishArt, DishRow, ForecastHighlights, typicalDemand } from './PrepBoard.jsx';

const policies = [
  { id: 'lean', label: 'Smaller' },
  { id: 'balanced', label: 'Usual' },
  { id: 'buffered', label: 'Extra' },
];

function batchFor(dish, policy) {
  return dish.plans[policy];
}

function suggested(dishes, policy) {
  return Object.fromEntries(dishes.map(dish => [dish.name, batchFor(dish, policy)]));
}

const fullDay = new Intl.DateTimeFormat('en-IN', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
const shortWeekday = new Intl.DateTimeFormat('en-IN', { weekday: 'short', timeZone: 'UTC' });
const updatedTime = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' });

function ForecastWeek({ record, disabled, onSelect }) {
  const selected = record.nextService.date;
  const first = new Date((record.earliestDate ?? record.firstDate) + 'T00:00:00Z');
  const last = new Date(record.lastDate + 'T00:00:00Z');
  const dates = [];
  for (const day = new Date(first); day <= last; day.setUTCDate(day.getUTCDate() + 1)) {
    dates.push(new Date(day));
  }
  return <section className="forecast-week" aria-label="Forecast date">
    <div className="forecast-week-heading">
      <span className="forecast-week-label">Forecast date</span>
      <h2>{fullDay.format(new Date(selected + 'T00:00:00Z'))}</h2>
      <small>{record.demo ? 'Jalgaon sample plan' : 'Chronos-2'}
        {record.generatedAt && <> · Updated {updatedTime.format(new Date(record.generatedAt))} IST</>}
      </small>
    </div>
    <div className="forecast-week-days" role="group" aria-label="Available forecast dates">
      {dates.map(day => {
        const iso = day.toISOString().slice(0, 10);
        return <button key={iso} type="button" data-date={iso} aria-label={fullDay.format(day)}
          aria-pressed={iso === selected} aria-disabled={disabled || undefined}
          onClick={() => { if (!disabled && selected !== iso) onSelect(iso); }}>
          <span>{shortWeekday.format(day)}</span><strong>{day.getUTCDate()}</strong>
        </button>;
      })}
    </div>
  </section>;
}

function KitchenSheet({ record, selectDate, changingDate, onSessionExpired, restaurantId, revision, toolbar, runForecast, refreshing }) {
  const { nextService, source, scorecard } = record;
  const { dishes, date, asOf } = nextService;
  const saved = record.saved;
  const locked = Boolean(record.locked);
  const [policy, setPolicy] = useState(saved?.policy || 'balanced');
  const [portions, setPortions] = useState(() => saved?.portions || suggested(dishes, 'balanced'));
  const [costs, setCosts] = useState(() => Object.fromEntries(
    Object.entries(saved?.costs || {}).map(([name, paise]) => [name, paise / 100])
  ));
  const [service, setService] = useState(saved?.service || { event: '', excluded: [] });
  const [saving, setSaving] = useState(false);
  const busy = saving || refreshing || changingDate;
  function refresh() {
    if (busy || (status === 'Unsaved changes' && !window.confirm('Replace your unsaved portion edits with a new prediction?'))) return;
    runForecast(record.demo ? null : date);
  }
  const [status, setStatus] = useState(saved ? 'Kitchen plan saved' : '');
  const [error, setError] = useState('');
  const isExcluded = name => service.excluded.includes(name);
  const ranked = [...dishes].sort((a, b) =>
    Number(isExcluded(a.name)) - Number(isExcluded(b.name)) || typicalDemand(b) - typicalDemand(a) || a.name.localeCompare(b.name)
  );
  const offered = ranked.filter(dish => !isExcluded(dish.name));
  const enteredCost = name => costs[name] !== undefined && costs[name] !== '';
  const priced = offered.filter(({ name }) => enteredCost(name));
  const total = offered.reduce((sum, { name }) => sum + Number(portions[name] || 0), 0);
  const budget = priced.reduce((sum, { name }) => sum + Math.round(Number(costs[name]) * 100) * Number(portions[name] || 0), 0);
  const [lastAdjustment, setLastAdjustment] = useState(null);
  const [expanded, setExpanded] = useState(null);
  const rowButtons = useRef(new Map());
  const peak = Math.max(1, ...offered.map(dish => typicalDemand(dish) ?? 0));
  const rail = useRef(null);
  const [sheetPage, setSheetPage] = useState(0);
  const size = 4;
  const pages = Array.from({ length: Math.ceil(ranked.length / size) }, (_, i) => ranked.slice(i * size, (i + 1) * size));
  usePageWheel(rail, pages.length);
  function turn(index, instant = false) {
    const page = rail.current?.children[index];
    if (!page) return;
    rail.current.scrollTo({left:page.offsetLeft,behavior:instant || matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth'});
    if (instant) setSheetPage(index);
  }
  function inspect(name) {
    turn(Math.floor(ranked.findIndex(d => d.name === name) / size), true);
    setExpanded(name);
    const button = rowButtons.current.get(name);
    button?.focus({ preventScroll: true });
    button?.scrollIntoView({ block: 'center', behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' });
  }
  const evidence = scorecard?.prepPolicies?.[policy];
  const scores = scorecard?.observations;
  function edit() {
    setLastAdjustment(null);
    setStatus('Unsaved changes');
    setError('');
  }
  const presetApplied = offered.every(dish => Number(portions[dish.name]) === batchFor(dish, policy));
  function choose(id) {
    if (policy === id && presetApplied) return;
    setPolicy(id);
    setPortions(suggested(dishes, id));
    edit();
  }
  function toggleDish(name, excluded) {
    setService(old => ({ ...old, excluded: excluded ? [...old.excluded, name] : old.excluded.filter(item => item !== name) }));
    edit();
  }
  async function save(event) {
    event.preventDefault();
    setSaving(true);
    setError('');
    try {
      const body = {
        policy, date, version: record.version,
        portions: Object.fromEntries(dishes.map(({ name }) => [name, isExcluded(name) ? 0 : Number(portions[name])])),
        costs: Object.fromEntries(dishes.filter(({ name }) => enteredCost(name)).map(({ name }) => [name, Math.round(Number(costs[name]) * 100)])),
        service: { event: service.event.trim(), excluded: service.excluded },
      };
      await request((record.demo ? '/prep/example' : '/prep/next') + (date === record.firstDate ? '' : '?date=' + date), { method: 'PUT', body });
      setLastAdjustment(null);
      setStatus('Kitchen plan saved');
    } catch (err) {
      if (err.status === 401) onSessionExpired();
      else setError(err.message);
    } finally {
      setSaving(false);
    }
  }
  return <div className="prep-page prep-next">
    {toolbar && createPortal(<button type="button" className="ledger-refresh predict-again" onClick={refresh} disabled={busy} aria-busy={refreshing} aria-label={refreshing ? 'Forecasting…' : 'Refresh prediction'}>
      <RefreshCw size={16} aria-hidden="true"/><span>{refreshing ? 'Forecasting…' : <>Refresh<span className="refresh-object"> prediction</span></>}</span>
    </button>, toolbar)}
    <header className="prep-hero">
      <ForecastWeek record={record} disabled={busy} onSelect={day => {
        if (status !== 'Unsaved changes' || window.confirm('Leave your unsaved portion edits?')) selectDate(day);
      }}/>
      <span className="prep-print-date">{formatDate(date)}</span>
    </header>
    {locked && <p className="prep-service-note">This service is complete. Open Kitchen log to see what happened.</p>}
    <PrepSavings savings={record.savings} date={date}/>
    <form onSubmit={save} onInvalid={event => {
      const drawer = event.target.closest('details');
      if (drawer) drawer.open = true;
    }}>
      <section className="prep-ticket" aria-label="Kitchen ticket">
        <div className="ticket-cover"><h2>Kitchen ticket</h2>
          <div className="cook-total"><strong>{formatUnits(total)}</strong><span>portions to cook</span></div>
          <img src="/prep-counter.webp" alt=""/>
        </div>
        <ForecastHighlights offered={offered} inspect={inspect}/>
        {offered.length > 0 && offered.every(dish => Number.isFinite(dish.expectedPortions)) && <p>Estimated demand across the menu · {formatUnits(offered.reduce((sum, dish) => sum + dish.expectedPortions, 0))} portions</p>}
        {priced.length > 0 && <small className="cook-print-budget">Ingredient budget {asRupees(budget)} for {priced.length} priced dishes</small>}
      </section>
      <section className="cook-sheet" aria-label="Interactive dine-in demand forecast">
        <header className="cook-heading"><h2>Kitchen prep sheet</h2>
          {pages.length > 1 && <nav className="prep-page-nav" aria-label="Dish pages">
            <button type="button" aria-label="Previous dishes" disabled={sheetPage===0} onClick={()=>turn(sheetPage-1)}><ChevronLeft size={18}/></button>
            <span aria-live="polite">{sheetPage+1} / {pages.length}</span>
            <button type="button" aria-label="Next dishes" disabled={sheetPage>=pages.length-1} onClick={()=>turn(sheetPage+1)}><ChevronRight size={18}/></button>
          </nav>}
          {lastAdjustment && <button type="button" className="portion-undo" disabled={busy || locked}
            aria-label={'Undo adjustment to ' + lastAdjustment.name} onClick={() => {
              setPortions(old => ({ ...old, [lastAdjustment.name]: lastAdjustment.before }));
              setStatus(lastAdjustment.priorStatus);
              setLastAdjustment(null);
            }}><Undo2 size={16} aria-hidden="true"/>Undo</button>}
          <span className="prep-sr" role="status">{lastAdjustment && lastAdjustment.name + ', ' + portions[lastAdjustment.name] + ' portions to cook'}</span>
        </header>
        <div className="cook-columns"><span>Dish</span><span>Typical sales</span><span>To cook</span></div>
        <div ref={rail} className="prep-dish-rail" tabIndex={0} role="group" aria-label="Browse dishes"
          onScroll={e => { const node=e.currentTarget; if(node.clientWidth) setSheetPage(Math.round(node.scrollLeft/node.clientWidth)); }}
          onKeyDown={e => { if(e.target!==e.currentTarget) return;
            const keys={ArrowLeft:sheetPage-1,ArrowRight:sheetPage+1,Home:0,End:pages.length-1};
            if(e.key in keys){ e.preventDefault();turn(keys[e.key]); }
          }}>
        {pages.map((group, i) => <ol className="cook-list" key={i} start={i*size+1}>{group.map(dish => <DishRow key={dish.name} dish={dish} off={isExcluded(dish.name)}
          register={button => { if (button) rowButtons.current.set(dish.name, button); else rowButtons.current.delete(dish.name); }}
          expanded={expanded === dish.name} onInspect={() => setExpanded(expanded === dish.name ? null : dish.name)}
          value={portions[dish.name]} peak={peak} rangeQualified={scorecard?.rangeQualified} disabled={busy || locked}
          onChange={(value, before) => {
            setPortions(old => ({ ...old, [dish.name]: value }));
            setLastAdjustment({ name: dish.name, before, priorStatus: status });
            setStatus('Unsaved changes');
            setError('');
          }}/>)}</ol>)}
        </div>
        <div className="prep-actions"><button className="prep-primary" disabled={busy || locked}><Check size={17}/>{saving ? 'Saving…' : 'Save kitchen plan'}</button>
          <button type="button" onClick={() => window.print()}><Printer size={17}/>Print kitchen sheet</button>
          <span role="status">{status}</span></div>
        {error && <p role="alert" className="notice feedback">{error}</p>}
      </section>

      <details className="service-setup">
        <summary className="setup-toggle"><SlidersHorizontal size={19} aria-hidden="true"/>
          <span>Customize service</span><small>{offered.length} of {dishes.length} dishes on menu</small><ChevronDown size={18} aria-hidden="true"/>
        </summary>
        <div className="setup-body">
          <section className="batch-studio" aria-labelledby="batch-title">
            <h3 id="batch-title">Batch size</h3>
            <p>Pick a batch to reset the portions for every dish.</p>
            <div className="batch-presets" role="group" aria-labelledby="batch-title">{policies.map(({id, label}) => {
              const amount = offered.reduce((sum, dish) => sum + batchFor(dish, id), 0);
              return <button key={id} type="button" aria-pressed={id === policy && presetApplied} disabled={busy || locked}
                onClick={() => choose(id)}>
                <span className="preset-name">{label}{id === policy && presetApplied && <Check size={15} aria-hidden="true"/>}</span>
                <strong>{formatUnits(amount)}</strong><span className="preset-unit">portions</span>
              </button>;
            })}</div>
            {evidence && <details className="setup-note prep-policy-evidence"><summary>Compare with past sales</summary>
              <p>Across {scores} recorded dish estimates, this batch would have produced <strong>{formatUnits(evidence.excess)} extra portions</strong> and left the kitchen <strong>{formatUnits(evidence.shortfall)} portions short</strong>.</p>
            </details>}
          </section>
          <section className="menu-studio" aria-labelledby="service-menu-title">
            <h3 id="service-menu-title">On the menu</h3><p>Tap a dish to take it off or put it back.</p>
            <div className="service-dishes">{dishes.map(({name}) => {
              const on = !isExcluded(name);
              const Mark = on ? Check : Minus;
              return <button type="button" key={name} aria-label={name} aria-pressed={on} disabled={busy || locked}
                onClick={() => toggleDish(name, on)}>
                <img src={dishArt(name)} alt=""/><span>{name}</span><Mark size={14} aria-hidden="true"/>
              </button>;
            })}</div>
            <details className="setup-note event-note"><summary><NotebookPen size={15} aria-hidden="true"/>
              {service.event ? 'Edit service note' : 'Add a service note'}</summary>
              <label>Event name<input type="text" value={service.event} placeholder="e.g. Local festival" disabled={busy || locked} maxLength={100}
                onChange={e => { setService({ ...service, event: e.target.value }); edit(); }}/></label>
              <small>For the kitchen team. A note leaves the forecast unchanged.</small>
            </details>
          </section>
        </div>
        <div className="setup-save"><span>{formatUnits(total)} portions to cook</span>
          <button type="submit" disabled={busy || locked || status !== 'Unsaved changes'}><Check size={16} aria-hidden="true"/>
            {saving ? 'Saving…' : status === 'Kitchen plan saved' ? 'Changes saved' : 'Save changes'}</button></div>
      </details>
      {service.event && <p className="service-memo"><NotebookPen size={16} aria-hidden="true"/>{service.event}</p>}
      <details className="prep-drawer"><summary><IndianRupee size={17} aria-hidden="true"/>Ingredient costs<ChevronDown size={16} aria-hidden="true"/></summary>
        <p>Enter the cost of making one portion.</p>
        <div className="prep-costs">{ranked.map(({ name }) => <label key={name}>{name} (₹)
          <input aria-label={'Cost per portion for ' + name} type="number" min="0" max="1000000" step="0.01" placeholder="Optional"
            value={costs[name] ?? ''} disabled={busy || isExcluded(name) || locked} onChange={e => { setCosts({ ...costs, [name]: e.target.value }); edit(); }}/>
        </label>)}</div>
        <p>Ingredient budget <strong>{priced.length ? asRupees(budget) : '—'}</strong> · {priced.length} of {offered.length} dishes priced</p>
      </details>
    </form>
    <details className="prep-drawer"><summary>Upcoming local weather</summary><ShopWeather restaurantId={restaurantId} revision={revision} onSessionExpired={onSessionExpired}/></details>
    <details className="prep-drawer"><summary><ChartNoAxesColumn size={17} aria-hidden="true"/>How we estimated sales<ChevronDown size={16} aria-hidden="true"/></summary>
      <p>{source}. Dine-in sales through {formatDate(asOf)}.</p>
      {record.demo && <a href="https://github.com/dnyaneshwarimahajan/BDM-project" target="_blank" rel="noreferrer">Jalgaon case study</a>}
      {nextService.context && <ForecastInputs context={nextService.context}/>}
      <Scorecard scores={scorecard}/>
    </details>
  </div>;
}

export function NextServicePrep({ restaurantId, revision, onSessionExpired, toolbar, onExampleChange }) {
  const [record, setRecord] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => { if (record) onExampleChange?.(record.demo); }, [record, onExampleChange]);
  const pickerFocus = useRef(null);
  const prepView = useRef(null);
  React.useLayoutEffect(() => {
    if (pickerFocus.current === record?.nextService.date && document.activeElement === document.body) {
      prepView.current?.querySelector('.forecast-week-days [aria-pressed="true"]')?.focus({ preventScroll: true });
    }
    pickerFocus.current = null;
  }, [record]);
  const pending = useRef(null);
  const [changingDate,setChangingDate] = useState(false);
  const [refreshing,setRefreshing] = useState(false);
  const [events,setEvents] = useState([]);
  const running = useRef(null);
  async function runForecast(date) {
    if (running.current) return;
    const controller = new AbortController();
    running.current = controller;
    setError(''); setEvents([]); setRefreshing(true);
    try {
      const updated = await refreshChronos(date ? 'date='+date : 'upcoming=1', controller.signal,
        message=>{if (!controller.signal.aborted) setEvents(previous=>[...previous,message]);});
      if (!controller.signal.aborted) {
        setRecord(updated);
        setEvents(previous=>[...previous,{stage:'ready',message:'Kitchen forecast ready',firstService:updated.firstDate}]);
      }
    } catch (err) {
      if (!controller.signal.aborted) {
        if (err.status===401) onSessionExpired(); else setError(err.message);
      }
    } finally {
      if (running.current===controller) { running.current=null; setRefreshing(false); }
    }
  }
  async function load(date, example = false) {
    pending.current?.abort();
    const controller = new AbortController();
    pending.current = controller;
    setChangingDate(true);
    setError('');
    try {
      const result=await request((example ? '/prep/example?' : '/prep/next?') + (date ? 'date=' + encodeURIComponent(date) : 'upcoming=1'), {signal:controller.signal});
      if (!controller.signal.aborted) setRecord(result);
    } catch(err) {
      if (controller.signal.aborted) return;
      if(err.status===401) onSessionExpired(); else setError(err.message);
    } finally { if(!controller.signal.aborted) setChangingDate(false); }
  }
  useEffect(() => {
    setRecord(null); setEvents([]); setRefreshing(false);
    void load();
    return () => {pending.current?.abort(); running.current?.abort(); running.current=null;};
  }, [restaurantId, revision, onSessionExpired]);
  return <div ref={prepView}><ForecastRun events={events} running={refreshing} selectedDate={record?.nextService.date}/>
    {error && <p className="notice" role="alert">{error}</p>}
    {record ? <KitchenSheet key={record.version + record.nextService.date} selectDate={date => { pickerFocus.current = date; return load(date, record.demo); }} changingDate={changingDate} toolbar={toolbar}
      refreshing={refreshing} runForecast={runForecast} restaurantId={restaurantId} revision={revision} record={record} onSessionExpired={onSessionExpired}/>
      : error ? <><button type="button" className="ledger-refresh" disabled={refreshing} onClick={()=>runForecast(null)}>Refresh prediction</button> <button type="button" disabled={refreshing || changingDate} onClick={()=>load(null,true)}>Open Jalgaon sample plan</button></>
      : !refreshing && <p role="status">Loading the kitchen forecast…</p>}
  </div>;
}
