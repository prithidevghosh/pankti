import React, { useEffect, useState } from 'react';
import { asRupees, request } from './api.js';
import { formatDate, formatUnits } from './PrepFacts.jsx';

const entryKey = ({ date, version }) => date + '/' + version;
const savedTime = new Intl.DateTimeFormat('en-IN', {
  day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Kolkata',
});

function OutcomeForm({ entry, onSave, onSessionExpired }) {
  const { outcome, kitchen } = entry;
  const dishes = Object.keys(kitchen.portions).sort();
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  const upcoming = !entry.demo && entry.date > today;
  const [prepared, setPrepared] = useState(outcome?.prepared || {});
  const [discarded, setDiscarded] = useState(outcome?.discarded || {});
  const [status, setStatus] = useState(outcome ? 'Kitchen outcome saved' : '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const complete = dishes.every(name => [prepared[name], discarded[name]].every(value =>
    value !== undefined && value !== '' && Number.isFinite(Number(value)) && Number(value) >= 0
  ) && Number(discarded[name]) <= Number(prepared[name]));
  const discardTotal = dishes.reduce((sum, name) => sum + Number(discarded[name] || 0), 0);
  const priced = dishes.filter(name => Number.isFinite(kitchen.costs?.[name]));
  const discardCost = priced.reduce((sum, name) => sum + Number(discarded[name] || 0) * kitchen.costs[name], 0);
  function change(setValues, name, value) {
    setValues(old => ({ ...old, [name]: value }));
    setError('');
    setStatus('Unsaved changes');
  }
  async function save(event) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const numbers = values => Object.fromEntries(dishes.map(name => [name, Number(values[name])]));
      const result = await request('/prep/log', {
        method: 'PUT', body: { date: entry.date, version: entry.version, prepared: numbers(prepared), discarded: numbers(discarded) },
      });
      onSave(result.entry);
      setStatus('Kitchen outcome saved');
    } catch (err) {
      if (err.status === 401) onSessionExpired();
      else setError(err.message);
    } finally {
      setBusy(false);
    }
  }
  return <form onSubmit={save}>
    <p>{upcoming ? 'Outcome entry opens on the service date in India.' : entry.demo ? 'Practice entry for the historical case study. Enter example quantities to try the kitchen log.' :
      'After service, enter what the kitchen prepared and discarded for each dish. Enter zero where appropriate.'}</p>
    <ul className="next-dishes">{dishes.map(name => <li key={name}>
      <div className="next-dish-name"><div><h3>{name}</h3><small>Planned {formatUnits(kitchen.portions[name])} portions</small></div></div>
      <label className="prep-input">Prepared
        <input aria-label={'Prepared portions for ' + name} type="number" min="0" max="10000" step="0.25" required disabled={busy || upcoming}
          value={prepared[name] ?? ''} onChange={e => change(setPrepared, name, e.target.value)}/>
      </label>
      <label className="prep-input">Discarded
        <input aria-label={'Discarded portions for ' + name} type="number" min="0" max={prepared[name] === undefined || prepared[name] === '' ? 10000 : prepared[name]} step="0.25" required disabled={busy || upcoming}
          value={discarded[name] ?? ''} onChange={e => change(setDiscarded, name, e.target.value)}/>
      </label>
    </li>)}</ul>
    <div className="prep-summary">
      <div><small>Discarded portions</small><strong>{complete ? formatUnits(discardTotal) : '—'}</strong></div>
      <div><small>Estimated ingredient cost of discards</small><strong>{complete && priced.length ? asRupees(discardCost) : '—'}</strong>
        <span>{priced.length} of {dishes.length} dishes have a saved cost</span></div>
    </div>
    {error && <p className="notice feedback" role="alert">{error}</p>}
    <div className="prep-actions"><button className="prep-primary" disabled={busy || upcoming}>{busy ? 'Saving…' : 'Save kitchen outcome'}</button>
      <span role="status">{status}</span></div>
  </form>;
}

export function KitchenLog({ restaurantId, revision, onSessionExpired }) {
  const [entries, setEntries] = useState(null);
  const [selected, setSelected] = useState('');
  const [error, setError] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    setEntries(null);
    setError('');
    request('/prep/log', { signal: controller.signal }).then(({ entries: records }) => {
      if (controller.signal.aborted) return;
      setEntries(records);
      setSelected(key => records.some(record => entryKey(record) === key) ? key : (records.length ? entryKey(records[0]) : ''));
    }).catch(err => {
      if (controller.signal.aborted) return;
      if (err.status === 401) onSessionExpired(); else setError(err.message);
    });
    return () => controller.abort();
  }, [restaurantId, revision, onSessionExpired]);
  if (!entries) return <p role={error ? 'alert' : 'status'} className="notice">{error || 'Loading saved services…'}</p>;
  if (!entries.length) return <section className="prep-page"><h2>Kitchen log</h2><p>Save a kitchen plan in Next service to record its prepared and discarded portions here.</p></section>;
  const entry = entries.find(record => entryKey(record) === selected);
  return <section className="prep-page prep-log">
    <header className="prep-context"><div><h2>Kitchen log</h2><p>{entry?.source}</p></div>
      <label>Logged service<select value={selected} onChange={e => setSelected(e.target.value)}>
        {entries.map(record => <option key={entryKey(record)} value={entryKey(record)}>
          {formatDate(record.date)}{record.demo ? ' · practice' : ''}{entries.filter(item => item.date === record.date).length > 1 && record.savedAt ? ' · saved ' + savedTime.format(new Date(record.savedAt)) : ''}
        </option>)}
      </select></label>
    </header>
    {entry && <OutcomeForm key={selected} entry={entry} onSessionExpired={onSessionExpired}
      onSave={updated => setEntries(old => old.map(record => entryKey(record) === entryKey(updated) ? updated : record))}/>}
  </section>;
}
