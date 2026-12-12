import React, { useEffect, useRef, useState } from 'react';
import { ArrowDownRight, ArrowRight, ArrowUpRight, ChevronDown, Droplet } from 'lucide-react';
import { request } from './api.js';
import { formatDate, formatUnits } from './PrepFacts.jsx';
import './shop-weather.css';

const reasons = {
  missing_api_key: 'Weather setup is incomplete.',
  provider_http_401: 'The weather service hasn’t accepted the API key yet.',
  provider_http_403: 'The weather service hasn’t granted forecast access.',
  incomplete_service_window: 'The forecast only covers part of your service.',
};

// A qualitative weather cue for walk-ins. The dish forecast and saved portions are independent.
function serviceOutlook({ temperatureC, rainProbability, rainMm }) {
  if (rainProbability >= .6 || rainMm >= 3)
    return { scene: 'rain', condition: 'Rain expected', direction: 'down', note: 'Rain during service may keep some people from walking over.' };
  if (temperatureC >= 35 || temperatureC <= 10)
    return temperatureC >= 35
      ? { scene: 'heat', condition: 'Hot outside', direction: 'down', note: 'Some guests may wait for cooler hours before heading out.' }
      : { scene: 'cool', condition: 'Cold outside', direction: 'down', note: 'Cold weather may keep some guests closer to home.' };
  if (rainProbability >= .25 || rainMm > 0)
    return { scene: 'showers', condition: 'Showers possible', direction: 'steady', note: 'A shower could delay a few arrivals. Plan for your usual crowd.' };
  if (temperatureC >= 18 && temperatureC <= 26)
    return { scene: 'mild', condition: 'Mild and dry', direction: 'up', note: 'Comfortable weather could bring a few extra people in on foot.' };
  return { scene: 'dry', condition: 'Mostly dry', direction: 'steady', note: 'Little rain is expected. Plan for your usual walk-in crowd.' };
}

const walkIns = {
  up: [ArrowUpRight, 'More walk-ins possible'],
  steady: [ArrowRight, 'Usual walk-ins expected'],
  down: [ArrowDownRight, 'Fewer walk-ins possible'],
};

function WeatherPostcard({ weather }) {
  const sceneRef = useRef(null);
  const [inView, setInView] = useState(false);
  useEffect(() => {
    const observer = new IntersectionObserver(([entry]) => setInView(entry.isIntersecting));
    observer.observe(sceneRef.current);
    return () => observer.disconnect();
  }, []);
  const { scene, condition, direction, note } = serviceOutlook(weather);
  const [Trend, label] = walkIns[direction];
  const wet = scene === 'rain' || scene === 'showers';
  return <>
    <div className="weather-postcard" ref={sceneRef} data-visible={inView} data-scene={scene}>
      <div className="weather-art" aria-hidden="true"/>
      <div className="weather-air" aria-hidden="true">
        {Array.from({ length: wet ? 9 : 3 }, (_, i) => <i key={i} style={{ '--i': i }}/>)}
      </div>
      <div className="weather-type">
        <strong>{Math.round(weather.temperatureC)}°C</strong>
        <span>{condition}</span>
      </div>
    </div>
    <div className="weather-advice" data-direction={direction}>
      <span className="weather-trend"><Trend size={22} aria-hidden="true"/></span>
      <div><small>Weather outlook for walk-ins</small><strong>{label}</strong><p>{note}</p></div>
    </div>
    <details className="weather-detail">
      <summary><Droplet size={14} aria-hidden="true"/>{Math.round(weather.rainProbability * 100)}% peak rain chance<ChevronDown size={15} aria-hidden="true"/></summary>
      <p>{formatUnits(weather.rainMm)} mm of rain forecast during service. The percentage is the highest chance of rain in any forecast interval during those hours.</p>
    </details>
  </>;
}

export function ShopWeather({ restaurantId, revision, onSessionExpired }) {
  const [result, setResult] = useState(null);
  const [retry, setRetry] = useState(0);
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
  }, [restaurantId, revision, onSessionExpired, retry]);
  const weather = result?.weather;
  return <section className="shop-weather" aria-label="Tomorrow’s shop weather">
    <header className="weather-dateline"><h3>Tomorrow’s shop weather</h3>
      {result?.date && <small>{[formatDate(result.date), result.place].filter(Boolean).join(' · ')}</small>}
    </header>
    {weather?.status === 'available' ? <WeatherPostcard weather={weather}/> :
      <div className="weather-pending">
        {!weather ? <p role="status">Checking the forecast…</p> : weather.reason === 'missing_location'
          ? <p><a href="#profile">Set your shop location</a> to see tomorrow’s weather.</p>
          : <><p role="status">{reasons[weather.reason] || 'Weather is temporarily unavailable.'}</p>
            <button type="button" onClick={() => setRetry(n => n + 1)}>Check again</button></>}
      </div>}
    {result?.calendar?.status === 'available' && <p>
      {result.calendar.events.map(e => e.name).join(' · ') || 'No listed holiday tomorrow'}
      {' · '}<a href={result.calendar.source} target="_blank" rel="noreferrer">Outlet holiday calendar</a>
    </p>}
  </section>;
}
