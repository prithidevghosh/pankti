import React, { useEffect, useState } from 'react';
import { indiaDay } from '../../../shared/menu-availability.mjs';
import { request } from './api.js';
import { stockMeasure } from './stock-measure.js';

export function DailyUsage({ version, onSessionExpired }) {
  const [date, setDate] = useState(() => indiaDay());
  const [snapshot, setSnapshot] = useState(null);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setError('');
    request('/inventory/usage?date=' + date, { signal: controller.signal })
      .then(value => { if (!controller.signal.aborted) setSnapshot(value); })
      .catch(err => {
        if (controller.signal.aborted) return;
        if (err.status === 401) onSessionExpired();
        else setError(err.message);
      });
    return () => controller.abort();
  }, [date, version, retry, onSessionExpired]);
  const day = snapshot?.date === date ? snapshot : null;
  return <section className="inv-usage" aria-label="Daily ingredient usage">
    <header><div><h3>Ingredients used</h3>
      <p>{day ? day.orders + (day.orders === 1 ? ' bill' : ' bills') + ' tracked on this date' : 'Usage by sale date'}</p></div>
      <label>Service date<input type="date" value={date} max={indiaDay()} onChange={e => { if (e.target.value) setDate(e.target.value); }} /></label>
    </header>
    {error ? <p role="alert">{error} <button onClick={() => setRetry(n => n + 1)}>Retry</button></p>
      : !day ? <p role="status">Loading usage…</p> : <>
        {day.incompleteOrders > 0 && <p className="inv-usage-gap">{day.incompleteOrders} {day.incompleteOrders === 1 ? 'bill has' : 'bills have'} incomplete deductions. Check the recipe mappings and shelf balances.</p>}
        {day.ingredients.length ? <table><thead><tr><th>Ingredient</th><th>From sales</th><th>Other kitchen use</th></tr></thead>
          <tbody>{day.ingredients.map(i => <tr key={i.name + '/' + i.unit}><th scope="row">{i.name}</th>
            <td>{stockMeasure(i.sales, i.unit)}{i.short > 0 && <small>{stockMeasure(i.short,i.unit)} short</small>}</td>
            <td>{i.kitchen ? stockMeasure(i.kitchen, i.unit) : '—'}</td></tr>)}</tbody></table>
          : <p>No ingredient deductions recorded for this date.</p>}
      </>}
  </section>;
}
