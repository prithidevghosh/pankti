import { createPortal } from 'react-dom';
import { RefreshCw } from 'lucide-react';
import React, { useEffect, useState } from 'react';
import { request, asRupees } from './api.js';
import './tomorrow-prep.css';
import { formatDate, formatUnits, Scorecard } from './PrepFacts.jsx';
import { KitchenLog } from './KitchenLog.jsx';
import { NextServicePrep } from './NextServicePrep.jsx';

function Comparison({ dishes, plan }) {
  const [costs, setCosts] = useState({});
  const excluded = plan.service?.excluded || [];
  const observed = dishes.filter(dish => Number.isFinite(dish.actual) && !excluded.includes(dish.name));
  const totals = { original: { excess: 0, short: 0 }, revised: { excess: 0, short: 0 } };
  let costDifference = 0;
  let priced = 0;
  for (const { name, actual } of observed) {
    for (const stage of ['original', 'revised']) {
      const delta = (plan[stage] || plan.original)[name] - actual;
      totals[stage].excess += Math.max(0, delta);
      totals[stage].short += Math.max(0, -delta);
    }
    if (costs[name] && Number.isFinite(Number(costs[name])) && Number(costs[name]) >= 0) {
      const change = Math.max(0, plan.original[name] - actual) -
        Math.max(0, (plan.revised || plan.original)[name] - actual);
      costDifference += change * Math.round(Number(costs[name]) * 100);
      priced++;
    }
  }
  return <section className="prep-results">
    <h2>Prep compared with sales</h2>
    <p>Based on recorded sales for {observed.length} of {dishes.length} dishes. Excess portions estimate potential overprep. Discards and unmet demand were not recorded.</p>
    {excluded.length > 0 && <p>Off-menu scenario dishes are excluded from both plan comparisons.</p>}
    {observed.length > 0 && <>
      <table><caption className="prep-sr">Estimated portions under each plan</caption>
        <thead><tr><th>Plan</th><th>Excess portions</th><th>Portions short</th></tr></thead>
        <tbody>{Object.entries(totals).map(([stage, values]) => <tr key={stage}>
          <th>{stage === 'original' ? 'Original' : 'Revised'}</th>
          <td>{formatUnits(values.excess)}</td><td>{formatUnits(values.short)}</td>
        </tr>)}</tbody>
      </table>
      <details><summary>Estimate ingredient cost</summary>
        <p>Enter your assumed cost per portion. This calculation applies only to the dishes you price.</p>
        <div className="prep-costs">{observed.map(({ name }) => <label key={name}>{name} (₹)
          <input type="number" step="0.01" min="0" value={costs[name] ?? ''} aria-label={'Ingredient cost for ' + name}
            onChange={e => setCosts({ ...costs, [name]: e.target.value })}/>
        </label>)}</div>
        {priced > 0 && <p aria-live="polite">Estimated excess cost {costDifference < 0 ? 'increase' : 'reduction'} for {priced} priced dishes: <strong>{asRupees(Math.abs(costDifference))}</strong></p>}
      </details>
    </>}
  </section>;
}

function HistoricalPrep({ restaurantId, revision, onSessionExpired }) {
  const [date, setDate] = useState('');
  const [data, setData] = useState(null);
  const [quantities, setQuantities] = useState({});
  const [service, setService] = useState({ event: '', excluded: [] });
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  function show(record) {
    setService(record.plan?.service || { event: '', excluded: [] });
    setData(record);
    setQuantities(record.plan?.revised || record.plan?.original || {});
  }

  useEffect(() => {
    const controller = new AbortController();
    setData(null);
    setError('');
    request('/prep' + (date ? '?date=' + encodeURIComponent(date) : ''), { signal: controller.signal })
      .then(record => { if (!controller.signal.aborted) show(record); })
      .catch(err => {
        if (controller.signal.aborted) return;
        if (err.status === 401) onSessionExpired();
        else setError(err.message);
      });
    return () => controller.abort();
  }, [date, restaurantId, revision, onSessionExpired]);

  async function save(stage) {
    setSaving(true);
    setError('');
    try {
      const body = { date: data.date, stage };
      if (stage === 'original' && (service.event.trim() || service.excluded.length)) {
        body.service = { event: service.event.trim(), excluded: service.excluded };
      }
      if (stage !== 'reveal') body.portions = Object.fromEntries(data.dishes.map(({ name }) => [
        name, service.excluded.includes(name) ? 0 : Number(quantities[name]),
      ]));
      show(await request('/prep/plan', { body }));
    } catch (err) {
      if (err.status === 401) onSessionExpired();
      else setError(err.message);
    } finally {
      setSaving(false);
    }
  }

  if (!data) return <p className="notice" role={error ? 'alert' : 'status'}>{error || 'Loading prep forecast…'}</p>;
  const { dishes, plan } = data;
  const revealed = Boolean(plan?.revealed);
  const saved = Boolean(plan?.original);
  const revised = Boolean(plan?.revised);
  const stage = saved ? 'revised' : 'original';
  const baselineDefault = data.defaultMethod === 'baseline';
  const estimate = dish => baselineDefault ? dish.baseline : dish.median ?? dish.baseline;
  const sorted = [...dishes].sort((a, b) => {
    if (saved) {
      const offMenuOrder = Number(service.excluded.includes(a.name)) - Number(service.excluded.includes(b.name));
      if (offMenuOrder) return offMenuOrder;
      const byEstimate = (estimate(b) ?? -1) - (estimate(a) ?? -1);
      if (byEstimate) return byEstimate;
    }
    return a.name.localeCompare(b.name);
  });
  return <div className="prep-page">
    <div className="prep-context"><div><h2>Experimental service replay</h2><p>{data.source}</p>
      <p>Replay {data.dishes.length} dishes selected from the opening fortnight’s sales. The records omit stockouts, complete kitchen demand and discarded food.</p>
      <a href="https://github.com/dnyaneshwarimahajan/BDM-project" target="_blank" rel="noreferrer">View source dataset</a></div>
      <label>Service date<select value={data.date} disabled={saving} onChange={e => setDate(e.target.value)}>
        {data.dates.map(value => <option key={value} value={value}>{formatDate(value)}</option>)}
      </select></label>
    </div>
    <section className="prep-sheet">
      <h2>{revealed ? 'Recorded sales' : saved ? 'Review tomorrow’s portions' : 'Your original prep plan'}</h2>
      <p>{revealed ? 'Compare each dish with the two plans you saved before seeing sales.' :
        revised ? 'Both plans are saved. Reveal the recorded sales to see how each plan would have performed.' : saved ? 'Dishes are ranked by expected portions. Compare the forecasts, then save the quantities you would cook.' :
        'Enter the portions you would prepare for each dish. Save your original plan to see the forecasts.'}</p>
      {saved && !revealed && (baselineDefault || !data.rangeQualified) && <p>Point estimates only. There is no validated range for the selected forecast.</p>}
      {error && <p className="notice feedback" role="alert">{error}</p>}
      <form onSubmit={e => { e.preventDefault(); void save(stage); }}>
        {!saved && <details className="prep-service"><summary>Service changes (optional)</summary>
          <p>Record a local event and any dishes you plan to take off the menu. The event label provides context for your plan.</p>
          <label className="prep-event">Event name<input type="text" maxLength={100} disabled={saving} value={service.event}
            onChange={e => setService({ ...service, event: e.target.value })}/></label>
          <fieldset><legend>Off menu for this service</legend>{dishes.map(({ name }) => <label key={name}>
            <input type="checkbox" checked={service.excluded.includes(name)} disabled={saving}
              onChange={e => setService({ ...service, excluded: e.target.checked ? [...service.excluded, name] : service.excluded.filter(item => item !== name) })}/>{name}
          </label>)}</fieldset>
        </details>}
        {saved && (service.event || service.excluded.length > 0) && <div className="prep-service-note">
          <strong>Owner’s service scenario</strong>{service.event && <p>{service.event}</p>}
          {service.excluded.length > 0 && <p>Off menu: {service.excluded.join(', ')}</p>}
        </div>}
        <ul className="prep-list">{sorted.map(dish => {
          const { name, median, low, high, method, baseline, actual } = dish;
          const offMenu = service.excluded.includes(name);
          const range = !offMenu && !baselineDefault && data.rangeQualified && Number.isFinite(low) && Number.isFinite(high);
          const expected = estimate(dish);
          const delta = saved && Number.isFinite(expected) ? plan.original[name] - expected : null;
          const forecastLabel = !Number.isFinite(median)
            ? 'Weekday baseline · limited dish history'
            : baselineDefault ? 'Weekday baseline · Chronos-2 challenger ' + formatUnits(median)
            : method + ' · Weekday baseline ' + formatUnits(baseline);
          return <li key={name}>
            <div className="prep-dish"><h3>{name}</h3>{offMenu && <p>Off menu in your scenario</p>}{saved && !offMenu && <p>{forecastLabel}</p>}
              {saved && !revealed && range && (plan.original[name] > high || plan.original[name] < low) &&
                <span className="prep-advice">{plan.original[name] > high ? 'Original plan above range' : 'Original plan below range'}</span>}
              {saved && !revealed && !offMenu && !range && delta !== null && Math.abs(delta) >= 1 && <span className="prep-advice">
                {delta > 0 ? 'Possible excess' : 'Possible shortage'} · plan {formatUnits(Math.abs(delta))} {delta > 0 ? 'above' : 'below'} estimate
              </span>}
            </div>
            {saved && <div className="prep-estimate"><small>{offMenu ? 'Scenario portions' : 'Expected portions'}</small><strong>{offMenu ? '0' : formatUnits(estimate(dish))}</strong>
              {range && <small>Range {formatUnits(low)}–{formatUnits(high)}</small>}</div>}
            {revealed ? <div className="prep-actual"><strong>{offMenu ? 'Recorded sales' : 'Sold'} {formatUnits(actual)}</strong>
              <small>Plan {formatUnits(plan.original[name])} → {formatUnits((plan.revised || plan.original)[name])}</small></div> :
              <label className="prep-input">{saved ? 'Revised portions' : 'Original portions'}
                <input required type="number" min="0" step="0.25" max="10000" disabled={saving || revised || offMenu} aria-label={(saved ? 'Revised portions for ' : 'Original portions for ') + name}
                  value={offMenu ? 0 : quantities[name] ?? ''} onChange={e => setQuantities({ ...quantities, [name]: e.target.value })}/>
                {saved && <small>Original {formatUnits(plan.original[name])}</small>}
              </label>}
          </li>;
        })}</ul>
        {!revealed && <div className="prep-actions">
          {revised ? <button className="prep-primary" type="button" disabled={saving} onClick={() => void save('reveal')}>Reveal actual sales</button> :
            <button className="prep-primary" disabled={saving}>{saving ? 'Saving…' : saved ? 'Save revised plan' : 'Save original plan'}</button>}
          {revised && <span role="status">Revised plan saved</span>}
        </div>}
      </form>
    </section>
    {revealed && <><Comparison key={data.date} dishes={dishes} plan={plan}/><Scorecard scores={data.scorecard}/></>}
  </div>;
}

export function TomorrowPrep({ toolbar, onReload, ...props }) {
  const [view, setView] = useState('next');
  const [showExample, setShowExample] = useState(false);
  return <>
    <nav className="prep-views" aria-label="Prep workspace">
      <button type="button" aria-pressed={view === 'next'} onClick={() => setView('next')}>Prep plan</button>
      <button type="button" aria-pressed={view === 'log'} onClick={() => setView('log')}>Kitchen log</button>
      {showExample && <button type="button" aria-pressed={view === 'replay'} onClick={() => setView('replay')}>Past example</button>}
    </nav>
    {view !== 'next' && toolbar && createPortal(<button className="ledger-refresh" aria-label="Reload saved prep data" onClick={onReload}>
      <RefreshCw size={15} aria-hidden="true"/>Reload</button>, toolbar)}
    {view === 'next' && <NextServicePrep onExampleChange={setShowExample} toolbar={toolbar} {...props}/>}
    {view === 'log' && <KitchenLog {...props}/>}
    {view === 'replay' && <HistoricalPrep {...props}/>}
  </>;
}
