import React, { useEffect, useState } from 'react';
import { CloudRain, CloudSun } from 'lucide-react';
import { request } from './api.js';
import { formatDate, formatUnits } from './PrepFacts.jsx';

const reasons = {
  missing_api_key: 'Weather setup is incomplete.',
  provider_http_401: 'OpenWeather hasn’t accepted the API key yet.',
  provider_http_403: 'This key has no access to the forecast.',
  incomplete_service_window: 'OpenWeather has partial coverage for these service hours.',
};

export function ShopWeather({ restaurantId, revision, onSessionExpired }) {
  const [result, setResult] = useState(null);
  useEffect(() => {
    const controller = new AbortController();
    setResult(null);
    request('/prep/weather', { signal: controller.signal }).then(data => {
      if (!controller.signal.aborted) setResult(data);
    }).catch(err => {
      if (controller.signal.aborted) return;
      if (err.status === 401) onSessionExpired();
      else setResult({ weather: { status: 'unknown' } });
    });
    return () => controller.abort();
  }, [restaurantId, revision, onSessionExpired]);
  const weather = result?.weather;
  const Icon = weather?.rainMm > 0 ? CloudRain : CloudSun;
  return <section className="shop-weather" aria-label="Tomorrow’s shop weather">
    <header><Icon size={20} aria-hidden="true"/><strong>Tomorrow’s shop weather</strong></header>
    {result?.date && <small>{[formatDate(result.date), result.place].filter(Boolean).join(' · ')}</small>}
    {!weather ? <p role="status">Checking OpenWeather…</p> :
      weather.status === 'available' ? <div className="weather-readings">
        <b>{formatUnits(weather.temperatureC)}°C</b>
        <span>{Math.round(weather.rainProbability * 100)}% peak rain chance<br/>{formatUnits(weather.rainMm)} mm forecast rain</span>
      </div> : weather.reason === 'missing_location'
        ? <p><a href="#profile">Set your shop location</a> to see the forecast.</p>
        : <p>{reasons[weather.reason] || 'Weather is temporarily unavailable.'}</p>}
    {weather?.status === 'available' && <small>Service hours · <a href="https://openweathermap.org/" target="_blank" rel="noreferrer">OpenWeather</a></small>}
  </section>;
}
