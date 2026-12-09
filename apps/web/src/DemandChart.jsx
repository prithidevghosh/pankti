import React, { useState } from 'react';
import { CloudRain, CalendarDays, SlidersHorizontal } from 'lucide-react';
import { formatUnits } from './PrepFacts.jsx';
import './demand-chart.css';

function shortDate(value) {
  return new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata' }).format(new Date(value + 'T12:00:00+05:30'));
}
export function ForecastInputs({ context }) {
  const weather = context?.weather;
  const calendar = context?.calendar;
  const rain = Number.isFinite(weather?.rainMm) ? formatUnits(weather.rainMm) + ' mm forecast rain' : '';
  const probability = Number.isFinite(weather?.rainProbability) ? Math.round(weather.rainProbability * 100) + '% peak rain chance' : '';
  const temperature = Number.isFinite(weather?.temperatureC) ? formatUnits(weather.temperatureC) + ' °C' : '';
  const weatherText = weather?.status === 'available' ? [rain, probability, temperature].filter(Boolean).join(' · ') || 'Weather forecast available' :
    weather?.reason === 'historical_forecast_unavailable' ? 'Weather forecast unavailable for this replay' : 'Weather unavailable for this forecast';
  const eventText = calendar?.status === 'available' ?
    calendar.events?.map(event => event.name).filter(Boolean).join(', ') || 'No listed public holiday' : 'Official calendar coverage unavailable';
  return <div className="forecast-inputs">
    <span><CloudRain size={17} aria-hidden="true"/>{weatherText}</span>
    <span><CalendarDays size={17} aria-hidden="true"/>{eventText}</span>
  </div>;
}

function DishHistory({ dish }) {
  const values = (dish.history || []).slice(-14);
  const [picked, setPicked] = useState(null);
  if (!values.length) return <p className="history-blank">No recent dine-in history available for this dish.</p>;
  const peak = Math.max(1, ...values.map(row => row.portions ?? row.quantity ?? 0));
  const selected = values.find(row => row.date === picked) ?? values.at(-1);
  const amount = selected.portions ?? selected.quantity;
  return <div className="dish-history">
    <div className="history-label"><strong>Recent dine-in sales</strong><span aria-live="polite">{shortDate(selected.date)} · {amount == null ? 'no record' : formatUnits(amount) + ' sold'}</span></div>
    <div className="history-bars">{values.map(row => {
      const count = row.portions ?? row.quantity;
      return <button type="button" key={row.date} className={count == null ? 'history-missing' : undefined}
        aria-label={dish.name + ', ' + shortDate(row.date) + ', ' + (count == null ? 'no record' : formatUnits(count) + ' sold')}
        aria-pressed={row.date === selected.date} onFocus={() => setPicked(row.date)} onClick={() => setPicked(row.date)}>
        <i style={{ height: count == null ? '100%' : Math.max(2, 100 * count / peak) + '%' }}/>
      </button>;
    })}</div>
    <div className="history-axis"><span>{shortDate(values[0].date)}</span><span>{shortDate(values.at(-1).date)}</span></div>
  </div>;
}

export function DemandChart({ ranked, portions, excluded, disabled, onPortions, rangeQualified }) {
  const [selectedName, setSelectedName] = useState('');
  const dish = ranked.find(row => row.name === selectedName) ?? ranked[0];
  if (!dish) return null;
  const amount = name => excluded.includes(name) ? 0 : Number(portions[name]) || 0;
  const ceiling = Math.max(5, Math.ceil(Math.max(...ranked.map(row => Math.max(row.high ?? 0, row.median ?? row.baseline ?? 0, amount(row.name)))) / 5) * 5);
  const percent = value => Math.max(0, Math.min(100, Number(value) / ceiling * 100));
  const sold = row => row.median ?? row.baseline;
  const unavailable = excluded.includes(dish.name);
  return <section className="forecast-board" aria-label="Interactive dine-in demand forecast">
    <div className="board-orders">
      <h2>Tomorrow’s dine-in demand</h2>
      <p>Choose a dish to see recent sales and adjust its batch.</p>
      <div className="demand-legend"><span><i/>Expected sales</span><span><i/>Model range</span><span><i/>Your batch</span></div>
      <div className="demand-ranking">{ranked.map(row => {
        const off = excluded.includes(row.name);
        const expected = sold(row);
        return <button type="button" key={row.name} aria-pressed={dish.name === row.name}
          aria-label={'Inspect forecast for ' + row.name} onClick={() => setSelectedName(row.name)}
          className={'demand-row' + (off ? ' dish-off' : '')}>
          <span className="dish-rank-name">{row.name}</span>
          <span className="portion-track" aria-hidden="true">
            {Number.isFinite(row.high) && <i className="forecast-band" style={{left: percent(row.low) + '%', width: (percent(row.high) - percent(row.low)) + '%'}}/>}
            <i className="forecast-bar" style={{ width: percent(expected) + '%' }}/>
            <i className="planned-tick" style={{ left: percent(amount(row.name)) + '%' }}/>
          </span>
          <strong>{off ? 'Off' : formatUnits(Math.round(expected))}</strong>
        </button>;
      })}</div>
      <div className="demand-axis"><span>0</span><span>{ceiling} portions</span></div>
    </div>
    <div className="dish-detail" aria-label={'Forecast detail for ' + dish.name}>
      <h3>{dish.name}</h3>
      <div className="dish-projection"><strong>{formatUnits(Math.round(sold(dish)))}</strong><div>expected portions
        <small>{Number.isFinite(dish.high) ? 'Model range ' + Math.floor(dish.low) + '–' + Math.ceil(dish.high) :
          'Limited sales history'}</small></div></div>
      {Number.isFinite(dish.high) && !rangeQualified && <small className="demand-caution">Range is provisional with this sales history.</small>}
      <DishHistory dish={dish} key={dish.name}/>
      <div className="batch-dial"><label htmlFor="forecast-batch"><SlidersHorizontal size={16} aria-hidden="true"/> Your batch</label>
        <output htmlFor="forecast-batch">{formatUnits(amount(dish.name))} portions</output>
        <input id="forecast-batch" type="range" aria-label={'Adjust batch for ' + dish.name}
          min={0} max={Math.max(ceiling, Math.ceil(amount(dish.name)) + 2)} step={0.25}
          value={amount(dish.name)} disabled={disabled || unavailable} onChange={e => onPortions(dish.name, e.target.value)}/>
        {unavailable && <small>Off menu for this service</small>}
      </div>
    </div>
  </section>;
}
