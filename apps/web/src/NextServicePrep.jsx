import { DemandChart, ForecastInputs } from './DemandChart.jsx';
import React, { useEffect, useState } from 'react';
import { asRupees, request } from './api.js';
import { formatDate, formatUnits, Scorecard } from './PrepFacts.jsx';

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
  const activePolicy = policies.find(option => option.id === policy);
  const evidence = scorecard?.prepPolicies?.[policy];
  const scores = scorecard?.observations;
  function edit() {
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
      setStatus('Kitchen plan saved');
    } catch (err) {
      if (err.status === 401) onSessionExpired();
      else setError(err.message);
    } finally {
      setSaving(false);
    }
  }
  return <div className="prep-page prep-next">
    <header className="prep-context prep-hero"><div>
      <p>{record.demo ? 'Case-study service' : 'Next service'} · {formatDate(date)}</p>
      <h2>Kitchen prep sheet</h2>
      <p>{source}</p>
      <small>Dine-in sales through {formatDate(asOf)}. This forecast covers {dishes.length} dishes.</small>
      {record.demo && <a className="prep-source-link" href="https://github.com/dnyaneshwarimahajan/BDM-project" target="_blank" rel="noreferrer">Jalgaon case study</a>}
    </div><img src="/serving-hatch.webp" alt="" /></header>
    <ForecastInputs context={nextService.context}/>
    <DemandChart rangeQualified={scorecard?.rangeQualified} ranked={ranked} portions={portions} excluded={service.excluded} disabled={saving || locked}
      onPortions={(name, value) => { setPortions({ ...portions, [name]: value }); edit(); }}/>
    {locked && <p className="prep-service-note">Outcome recorded. This kitchen plan is locked. Open Kitchen log to review the service.</p>}
    <form onSubmit={save}>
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
      <details className="prep-service"><summary>Service changes</summary>
        <p>Record a local event and confirm any menu changes. An event name alone leaves the model estimates unchanged.</p>
        <label className="prep-event">Event name<input type="text" value={service.event} disabled={saving || locked} maxLength={100}
          onChange={e => { setService({ ...service, event: e.target.value }); edit(); }}/></label>
        <fieldset disabled={saving || locked}><legend>Off menu for this service</legend>{dishes.map(({ name }) =>
          <label key={name}><input type="checkbox" checked={isExcluded(name)} onChange={e => toggleDish(name, e.target.checked)}/>{name}</label>)}</fieldset>
      </details>
      <div className="prep-summary">
        <div><small>Planned portions</small><strong>{formatUnits(total)}</strong><span>across {offered.length} offered dishes</span></div>
        <div><small>Ingredient budget</small><strong>{priced.length ? asRupees(budget) : '—'}</strong><span>{priced.length ? priced.length + ' of ' + offered.length + ' offered dishes priced' : 'Add your cost per portion below'}</span></div>
      </div>
      {service.event && <p className="prep-service-note">Service note · {service.event}</p>}
      <section className="prep-sheet"><h2>Batch quantities</h2>
        <p>Set the batch for each dish and enter its ingredient cost to price your plan.</p>
        <ol className="next-dishes">{ranked.map((dish, index) => {
          const { name, median, low, high } = dish;
          const off = isExcluded(name);
          const batch = off ? 0 : portions[name];
          const modeled = Number.isFinite(median) && dish.plans;
          const demand = modeled
            ? 'Expected ' + formatUnits(median) + ' · range ' + formatUnits(low) + '–' + formatUnits(high)
            : 'Weekday estimate ' + formatUnits(dish.baseline) + ' · limited history';
          return <li key={name}>
            <div className="next-dish-name"><span>{off ? '—' : index + 1}</span><div><h3>{name}</h3>
              <small>{off ? 'Off menu for this service' : demand}</small>
              {!off && <small>{modeled ? activePolicy.label + ' batch' : 'Provisional batch'} · {formatUnits(batchFor(dish, policy))} portions</small>}
            </div></div>
            <label className="prep-input">Batch portions
              <input aria-label={'Batch portions for ' + name} type="number" required min="0" step="0.25" max="10000"
                disabled={off || saving || locked} value={batch} onChange={e => { setPortions({ ...portions, [name]: e.target.value }); edit(); }}/>
            </label>
            <label className="prep-input">Cost / portion (₹)
              <input aria-label={'Cost per portion for ' + name} type="number" min="0" max="1000000" step="0.01" placeholder="Optional"
                value={costs[name] ?? ''} disabled={saving || off || locked} onChange={e => { setCosts({ ...costs, [name]: e.target.value }); edit(); }}/>
            </label>
          </li>;
        })}</ol>
      </section>
      {error && <p role="alert" className="notice feedback">{error}</p>}
      <div className="prep-actions"><button className="prep-primary" disabled={saving || locked}>{saving ? 'Saving…' : 'Save kitchen plan'}</button>
        <button type="button" onClick={() => window.print()}>Print kitchen sheet</button>
        <span role="status">{status}</span></div>
    </form>
    <p className="prep-source-note">The ledger records sales. Stockouts and discarded food were unmeasured. The ingredient budget uses the costs you enter.</p>
    <Scorecard scores={scorecard}/>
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
