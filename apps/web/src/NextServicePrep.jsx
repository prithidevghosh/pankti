import { ForecastInputs } from './DemandChart.jsx';
import React, { useEffect, useRef, useState } from 'react';
import { asRupees, request } from './api.js';
import { formatDate, formatUnits, Scorecard } from './PrepFacts.jsx';

import { CalendarDays, Check, CookingPot, Printer, Undo2 } from 'lucide-react';
import { DishRow, ForecastHighlights } from './PrepBoard.jsx';

const policies = [
  { id: 'lean', label: 'Lean', detail: 'Less food left over' },
  { id: 'balanced', label: 'Balanced', detail: 'Typical demand' },
  { id: 'buffered', label: 'Buffered', detail: 'More ready to serve' },
];

function batchFor(dish, policy) {
  return dish.plans?.[policy] ?? Math.max(0, Math.round(dish.baseline));
}

function suggested(dishes, policy) {
  return Object.fromEntries(dishes.map(dish => [dish.name, batchFor(dish, policy)]));
}

function KitchenSheet({ record, onSessionExpired }) {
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
  function choose(id) {
    if (policy === id) return;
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
    <header className="prep-hero">
      <div className="prep-dateline"><span><CalendarDays size={17}/>{formatDate(date)}</span>
        <span>{record.demo ? 'Jalgaon sample plan' : 'Dine-in forecast'}</span></div>
    </header>
    {locked && <p className="prep-service-note">This service is complete. Open Kitchen log to see what happened.</p>}
    <form onSubmit={save} onInvalid={event => {
      const drawer = event.target.closest('details');
      if (drawer) drawer.open = true;
    }}>
      <div className="prep-workbench">
      <section className="cook-sheet" aria-label="Interactive dine-in demand forecast">
        <header className="cook-heading"><h2>Kitchen prep sheet</h2>
          <p>Tap + or − for one portion. Hold for a larger batch.</p>
          {lastAdjustment && <button type="button" className="portion-undo" disabled={saving || locked}
            aria-label={'Undo adjustment to ' + lastAdjustment.name} onClick={() => {
              setPortions(old => ({ ...old, [lastAdjustment.name]: lastAdjustment.before }));
              setStatus(lastAdjustment.priorStatus);
              setLastAdjustment(null);
            }}><Undo2 size={16} aria-hidden="true"/>Undo</button>}
          <span className="prep-sr" role="status">{lastAdjustment && lastAdjustment.name + ', ' + portions[lastAdjustment.name] + ' portions to cook'}</span>
        </header>
        <div className="cook-columns"><span>Dish &amp; expected sales</span><span>Portions to cook</span></div>
        <ol className="cook-list">{ranked.map(dish => <DishRow key={dish.name} dish={dish} off={isExcluded(dish.name)}
          register={button => { if (button) rowButtons.current.set(dish.name, button); else rowButtons.current.delete(dish.name); }}
          expanded={expanded === dish.name} onInspect={() => setExpanded(expanded === dish.name ? null : dish.name)}
          value={portions[dish.name]} peak={peak} rangeQualified={scorecard?.rangeQualified} disabled={saving || locked}
          onChange={(value, before) => {
            setPortions(old => ({ ...old, [dish.name]: value }));
            setLastAdjustment({ name: dish.name, before, priorStatus: status });
            setStatus('Unsaved changes');
            setError('');
          }}/>)}</ol>
      </section>
      <aside className="prep-ticket" aria-label="Kitchen ticket">
        <div className="ticket-cover"><h2><CookingPot size={19}/>Kitchen ticket</h2>
          <div className="cook-total"><strong>{formatUnits(total)}</strong><span>portions to cook</span></div>
          <img src="/prep-counter.webp" alt=""/>
        </div>
        <ForecastHighlights offered={offered} inspect={inspect}/>
        {priced.length > 0 && <small className="cook-print-budget">Ingredient budget {asRupees(budget)} for {priced.length} priced dishes</small>}
        <div className="prep-actions"><button className="prep-primary" disabled={saving || locked}><Check size={17}/>{saving ? 'Saving…' : 'Save kitchen plan'}</button>
          <button type="button" onClick={() => window.print()}><Printer size={17}/>Print kitchen sheet</button>
          <span role="status">{status}</span></div>
        {error && <p role="alert" className="notice feedback">{error}</p>}
      </aside>
      </div>
      <details className="prep-drawer"><summary>Change batch sizes for all dishes</summary>
      <fieldset className="prep-policy" disabled={saving || locked}>
        <legend>Choose a prep target</legend>
        <p>Changing the target sets a fresh batch quantity for each dish. You can then adjust individual portions.</p>
        <div className="prep-policy-options">{policies.map(({ id, label, detail }) =>
          <label key={id} className={id === policy ? 'selected' : ''}>
            <input type="radio" name="prep-policy" aria-label={label} checked={policy === id} onChange={() => choose(id)} />
            <span><strong>{label}</strong><small>{detail}</small></span>
          </label>)}</div>
      </fieldset>
      {evidence && <p className="prep-policy-evidence">In the historical check, this target would have left <strong>{formatUnits(evidence.excess)} extra portions</strong> and fallen <strong>{formatUnits(evidence.shortfall)} portions short</strong> across {scores} scored dish-days. Your edits apply only to this sheet.</p>}
      </details>
      <details className="prep-drawer prep-service"><summary>Service changes</summary>
        <p>Record a local event and confirm any menu changes. An event name alone leaves the model estimates unchanged.</p>
        <label className="prep-event">Event name<input type="text" value={service.event} disabled={saving || locked} maxLength={100}
          onChange={e => { setService({ ...service, event: e.target.value }); edit(); }}/></label>
        <fieldset disabled={saving || locked}><legend>Off menu for this service</legend>{dishes.map(({ name }) =>
          <label key={name}><input type="checkbox" checked={isExcluded(name)} onChange={e => toggleDish(name, e.target.checked)}/>{name}</label>)}</fieldset>
      </details>
      {service.event && <p className="prep-service-note">Service note · {service.event}</p>}
      <details className="prep-drawer"><summary>Ingredient costs</summary>
        <p>Enter the cost of making one portion.</p>
        <div className="prep-costs">{ranked.map(({ name }) => <label key={name}>{name} (₹)
          <input aria-label={'Cost per portion for ' + name} type="number" min="0" max="1000000" step="0.01" placeholder="Optional"
            value={costs[name] ?? ''} disabled={saving || isExcluded(name) || locked} onChange={e => { setCosts({ ...costs, [name]: e.target.value }); edit(); }}/>
        </label>)}</div>
        <p>Ingredient budget <strong>{priced.length ? asRupees(budget) : '—'}</strong> · {priced.length} of {offered.length} dishes priced</p>
      </details>
    </form>
    <details className="prep-drawer"><summary>How we estimated sales</summary>
      <p>{source}. Dine-in sales through {formatDate(asOf)}.</p>
      {record.demo && <a href="https://github.com/dnyaneshwarimahajan/BDM-project" target="_blank" rel="noreferrer">Jalgaon case study</a>}
      <ForecastInputs context={nextService.context}/>
      <Scorecard scores={scorecard}/>
    </details>
  </div>;
}

export function NextServicePrep({ restaurantId, revision, onSessionExpired }) {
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
  return <KitchenSheet record={record} onSessionExpired={onSessionExpired}/>;
}
