import { createPortal } from 'react-dom';
import { ShopWeather } from './ShopWeather.jsx';
import { ForecastInputs } from './DemandChart.jsx';
import React, { useEffect, useRef, useState } from 'react';
import { asRupees, request } from './api.js';
import { formatDate, formatUnits, Scorecard } from './PrepFacts.jsx';

import { CalendarDays, ChartNoAxesColumn, Check, IndianRupee, Printer, RefreshCw, Undo2, ChevronDown, Minus, NotebookPen, SlidersHorizontal } from 'lucide-react';
import { dishArt, DishRow, ForecastHighlights } from './PrepBoard.jsx';

const policies = [
  { id: 'lean', label: 'Smaller' },
  { id: 'balanced', label: 'Usual' },
  { id: 'buffered', label: 'Extra' },
];

function batchFor(dish, policy) {
  return dish.plans?.[policy] ?? Math.max(0, Math.round(dish.baseline));
}

function suggested(dishes, policy) {
  return Object.fromEntries(dishes.map(dish => [dish.name, batchFor(dish, policy)]));
}

function KitchenSheet({ record, onSessionExpired, restaurantId, revision, toolbar, onUpdated }) {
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
  const [refreshing, setRefreshing] = useState(false);
  const [refreshError, setRefreshError] = useState('');
  const job = useRef(null);
  const busy = saving || refreshing;
  useEffect(() => () => job.current?.abort(), []);
  async function refresh() {
    if (busy || job.current) return;
    if (status === 'Unsaved changes' && !window.confirm('Replace your unsaved portion edits with a new prediction?')) return;
    const controller = new AbortController();
    job.current = controller;
    setRefreshing(true);
    setRefreshError('');
    try {
      const updated = await request('/prep/refresh', { method: 'POST', signal: controller.signal });
      if (!controller.signal.aborted) onUpdated(updated);
    } catch (err) {
      if (controller.signal.aborted) return;
      if (err.status === 401) onSessionExpired();
      else setRefreshError(err.message);
    } finally {
      if (!controller.signal.aborted) setRefreshing(false);
      job.current = null;
    }
  }
  const [status, setStatus] = useState(saved ? 'Kitchen plan saved' : '');
  const [error, setError] = useState('');
  const isExcluded = name => service.excluded.includes(name);
  const ranked = [...dishes].sort((a, b) =>
    Number(isExcluded(a.name)) - Number(isExcluded(b.name)) || (b.median ?? b.baseline) - (a.median ?? a.baseline) || a.name.localeCompare(b.name)
  );
  const offered = ranked.filter(dish => !isExcluded(dish.name));
  const enteredCost = name => costs[name] !== undefined && costs[name] !== '';
  const priced = offered.filter(({ name }) => enteredCost(name));
  const total = offered.reduce((sum, { name }) => sum + Number(portions[name] || 0), 0);
  const budget = priced.reduce((sum, { name }) => sum + Math.round(Number(costs[name]) * 100) * Number(portions[name] || 0), 0);
  const [lastAdjustment, setLastAdjustment] = useState(null);
  const [expanded, setExpanded] = useState(null);
  const rowButtons = useRef(new Map());
  const peak = Math.max(1, ...offered.map(dish => dish.median ?? dish.baseline ?? 0));
  function inspect(name) {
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
      await request('/prep/next', { method: 'PUT', body });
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
      <div className="prep-dateline"><span><CalendarDays size={17}/>{formatDate(date)}</span>
        <span>{record.demo ? 'Jalgaon sample plan' : 'Dine-in forecast'}</span></div>
      {refreshing ? <p className="forecast-feedback" role="status">Updating tomorrow’s portions from your latest dine-in bills and local conditions…</p> :
        refreshError ? <p className="forecast-feedback" role="alert">{refreshError}</p> :
        record.generatedAt && <small className="forecast-feedback">Updated {new Intl.DateTimeFormat('en-IN', { day:'numeric', month:'short', hour:'numeric', minute:'2-digit', timeZone:'Asia/Kolkata' }).format(new Date(record.generatedAt))} IST · {dishes.some(d => d.method === 'Chronos-2') ? 'Chronos-2 forecast' : 'Weekday estimates'} · {nextService.context?.weather?.status === 'available' ? 'Weather included' : 'Weather unavailable for this run'}</small>}
    </header>
    {locked && <p className="prep-service-note">This service is complete. Open Kitchen log to see what happened.</p>}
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
        {priced.length > 0 && <small className="cook-print-budget">Ingredient budget {asRupees(budget)} for {priced.length} priced dishes</small>}
      </section>
      <section className="cook-sheet" aria-label="Interactive dine-in demand forecast">
        <header className="cook-heading"><h2>Kitchen prep sheet</h2>
          <p>Select a dish for its sales history. Adjust the quantity to cook.</p>
          {lastAdjustment && <button type="button" className="portion-undo" disabled={busy || locked}
            aria-label={'Undo adjustment to ' + lastAdjustment.name} onClick={() => {
              setPortions(old => ({ ...old, [lastAdjustment.name]: lastAdjustment.before }));
              setStatus(lastAdjustment.priorStatus);
              setLastAdjustment(null);
            }}><Undo2 size={16} aria-hidden="true"/>Undo</button>}
          <span className="prep-sr" role="status">{lastAdjustment && lastAdjustment.name + ', ' + portions[lastAdjustment.name] + ' portions to cook'}</span>
        </header>
        <div className="cook-columns"><span>Dish</span><span>Expected sales</span><span>To cook</span></div>
        <ol className="cook-list">{ranked.map(dish => <DishRow key={dish.name} dish={dish} off={isExcluded(dish.name)}
          register={button => { if (button) rowButtons.current.set(dish.name, button); else rowButtons.current.delete(dish.name); }}
          expanded={expanded === dish.name} onInspect={() => setExpanded(expanded === dish.name ? null : dish.name)}
          value={portions[dish.name]} peak={peak} rangeQualified={scorecard?.rangeQualified} disabled={busy || locked}
          onChange={(value, before) => {
            setPortions(old => ({ ...old, [dish.name]: value }));
            setLastAdjustment({ name: dish.name, before, priorStatus: status });
            setStatus('Unsaved changes');
            setError('');
          }}/>)}</ol>
        <div className="prep-actions"><button className="prep-primary" disabled={busy || locked}><Check size={17}/>{saving ? 'Saving…' : 'Save kitchen plan'}</button>
          <button type="button" onClick={() => window.print()}><Printer size={17}/>Print kitchen sheet</button>
          <span role="status">{status}</span></div>
        {error && <p role="alert" className="notice feedback">{error}</p>}
      </section>
      <ShopWeather restaurantId={restaurantId} revision={revision} onSessionExpired={onSessionExpired}/>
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
              <p>Across {scores} historical dish estimates, this batch would have produced <strong>{formatUnits(evidence.excess)} extra portions</strong> and left the kitchen <strong>{formatUnits(evidence.shortfall)} portions short</strong>.</p>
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
    <details className="prep-drawer"><summary><ChartNoAxesColumn size={17} aria-hidden="true"/>How we estimated sales<ChevronDown size={16} aria-hidden="true"/></summary>
      <p>{source}. Dine-in sales through {formatDate(asOf)}.</p>
      {record.demo && <a href="https://github.com/dnyaneshwarimahajan/BDM-project" target="_blank" rel="noreferrer">Jalgaon case study</a>}
      <ForecastInputs context={nextService.context}/>
      <Scorecard scores={scorecard}/>
    </details>
    <footer className="prep-weather-credit"><a href="https://openweathermap.org/" target="_blank" rel="noreferrer">
      Weather data provided by <img src="/weather-credit.png" alt="OpenWeather"/></a>
      <a href="https://opendatacommons.org/licenses/odbl/1-0/" target="_blank" rel="noreferrer">ODbL</a>
    </footer>
  </div>;
}

export function NextServicePrep({ restaurantId, revision, onSessionExpired, toolbar }) {
  const [record, setRecord] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    setRecord(null);
    setError('');
    request('/prep/next', { signal: controller.signal }).then(result => {
      if (!controller.signal.aborted) setRecord(result);
    }).catch(err => {
      if (controller.signal.aborted) return;
      if (err.status === 401) onSessionExpired();
      else setError(err.message);
    });
    return () => controller.abort();
  }, [restaurantId, revision, onSessionExpired]);
  if (!record) return <p className="notice" role={error ? 'alert' : 'status'}>{error || 'Loading the kitchen forecast…'}</p>;
  return <KitchenSheet key={record.version} toolbar={toolbar} onUpdated={setRecord} restaurantId={restaurantId} revision={revision} record={record} onSessionExpired={onSessionExpired}/>;
}
