import React, { useState } from 'react';
import { stockMeasure } from './stock-measure.js';

const keyOf = item => JSON.stringify([item.name, item.unit]);
const dayLabel = (date, month) => new Intl.DateTimeFormat('en-IN', {
  timeZone: 'UTC', day: 'numeric', ...(month && { month: 'short' })
}).format(new Date(date));

export function UsageChart({ trend }) {
  const [selection, setSelection] = useState('');
  const [pinned, setPinned] = useState(null);
  const choices = new Map();
  for (const day of trend) {
    for (const item of day.ingredients) choices.set(keyOf(item), item);
  }
  const options = [...choices.values()].sort((a,b) => a.name.localeCompare(b.name));
  const recent = trend.findLast(day => day.ingredients.some(i => i.sales + i.kitchen > 0));
  const item = choices.get(selection) ?? recent?.ingredients.find(i => i.sales + i.kitchen > 0) ?? options[0];
  const series = trend.map(day => {
    const entry = item && day.ingredients.find(i => keyOf(i) === keyOf(item));
    return { date: day.date, sales: entry?.sales ?? 0, kitchen: entry?.kitchen ?? 0 };
  });
  const peak = Math.max(...series.map(d => d.sales + d.kitchen));
  const active = series.find(d => d.date === pinned) ?? series.at(-1);
  const measure = value => item ? stockMeasure(value, item.unit) : '0';
  return <figure className="usage-chart" aria-label="Seven-day ingredient usage">
    <figcaption>
      <div><h4>Usage over the week</h4><p>{dayLabel(trend[0].date,true)} – {dayLabel(trend.at(-1).date,true)}</p></div>
      {item && <label>Ingredient<select value={keyOf(item)} onChange={e => setSelection(e.target.value)}>
        {options.map(i => <option key={keyOf(i)} value={keyOf(i)}>{i.name} ({i.unit})</option>)}
      </select></label>}
    </figcaption>
    <div className="usage-chart-legend"><span>From sales</span><span>Other kitchen use</span></div>
    <div className="usage-chart-plot" aria-label={item ? 'Daily deductions for ' + item.name : 'No recorded deductions'}>
      <div className="usage-chart-axis" aria-hidden="true"><span>{peak ? measure(peak) : ''}</span><span>0</span></div>
      <div className="usage-chart-days">{series.map(d => <button type="button" key={d.date}
        aria-pressed={d.date === active.date}
        aria-label={dayLabel(d.date,true) + ', from sales ' + measure(d.sales) + ', other kitchen use ' + measure(d.kitchen)}
        onClick={() => setPinned(d.date)}>
        <span className="usage-chart-column" aria-hidden="true">
          <i className="usage-chart-kitchen" style={{height:(peak ? d.kitchen / peak * 100 : 0) + '%'}} />
          <i className="usage-chart-sales" style={{height:(peak ? d.sales / peak * 100 : 0) + '%'}} />
        </span>
        <span>{dayLabel(d.date,false)}</span>
      </button>)}</div>
    </div>
    <p className="usage-chart-reading" aria-live="polite">{item
      ? <><strong>{dayLabel(active.date,true)}</strong> · {measure(active.sales)} from sales · {measure(active.kitchen)} other kitchen use</>
      : 'No ingredient deductions recorded this week.'}</p>
  </figure>;
}
