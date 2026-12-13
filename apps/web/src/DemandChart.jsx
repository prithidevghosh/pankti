import React, { useState } from 'react';
import { CloudRain, CalendarDays } from 'lucide-react';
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
  const reasons = {
    missing_location: 'Set the outlet pin in Profile, then refresh the prediction',
    incomplete_service_window: 'OpenWeather does not cover this full service window yet',
    missing_api_key: 'Weather provider key is missing',
    historical_forecast_unavailable: 'No live weather for this replay',
    no_saved_outlet_forecast: 'No archived weather forecast for this service',
  };
  const weatherText = weather?.status === 'available' ? [rain, probability, temperature].filter(Boolean).join(' · ') || 'Weather forecast available' :
    reasons[weather?.reason] || 'Weather unavailable for this forecast';
  const eventText = calendar?.status === 'available' ?
    calendar.events?.map(event => event.name).filter(Boolean).join(', ') || 'No listed public holiday' : !calendar?.region ? 'Set the outlet state in Profile to check its holiday calendar' : 'Official calendar coverage unavailable for this date';
  return <div className="forecast-inputs">
    <span><CloudRain size={17} aria-hidden="true"/>{weatherText}</span>
    <span><CalendarDays size={17} aria-hidden="true"/>{eventText}{calendar?.source && <> · <a href={calendar.source} target="_blank" rel="noreferrer">View calendar</a></>}</span>
  </div>;
}

export function DishHistory({ dish }) {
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
