const HOUR = 3_600_000;
const noWeather = reason => ({status: 'unknown', reason, provider: 'OpenWeather',
  rainMm: null, rainProbability: null, temperatureC: null});
const validNumber = (v, min, max) => Number.isFinite(v) && v >= min && v <= max;

export function summarizeWeather(list, start, end) {
  const windows = new Set();
  let covered = 0, rain = 0, temp = 0, maxProbability = 0;
  for (const slot of list ?? []) {
    // OpenWeather rain.3h is the accumulation in the preceding three hours.
    const boundary = slot.dt * 1000;
    const duration = Math.min(boundary, end) - Math.max(boundary - 3 * HOUR, start);
    if (!Number.isFinite(duration) || duration <= 0 || windows.has(boundary)) continue;
    const mm = slot.rain?.['3h'] ?? 0; // OpenWeather omits the rain object on dry slots.
    if (!validNumber(slot.pop, 0, 1) || !Number.isFinite(slot.main?.temp) || !validNumber(mm, 0, Infinity))
      return noWeather('incomplete_service_window');
    windows.add(boundary);
    covered += duration;
    rain += mm * duration / (3 * HOUR);
    temp += slot.main.temp * duration;
    maxProbability = Math.max(maxProbability, slot.pop);
  }
  if (covered !== end - start) return noWeather('incomplete_service_window');
  const round = v => Math.round(v * 100) / 100;
  return {status: 'available', provider: 'OpenWeather', rainMm: round(rain),
    rainProbability: round(maxProbability), temperatureC: round(temp / covered)};
}

export async function serviceWeather({location, date, asOfMs = Date.now(), serviceHours = {start: 0, end: 24},
  apiKey = process.env.OPENWEATHER_API_KEY, fetchImpl = globalThis.fetch, now = Date.now}) {
  const {start, end} = serviceHours;
  if (!validNumber(start, 0, 23.99) || !validNumber(end, 0, 24) || start === end)
    throw new TypeError('Provide distinct opening and closing hours for the service');
  const midnight = Date.parse(date + 'T00:00:00+05:30');
  const from = midnight + start * HOUR, to = midnight + (end > start ? end : end + 24) * HOUR;
  const requestedAt = now();
  let weather;
  if (!validNumber(location?.latitude, -90, 90) || !validNumber(location?.longitude, -180, 180)) {
    weather = noWeather('missing_location');
  } else if (Math.abs(asOfMs - requestedAt) > 5 * 60_000 || requestedAt >= midnight) {
    weather = noWeather('historical_forecast_unavailable');
  } else if (!apiKey) {
    weather = noWeather('missing_api_key');
  } else {
    const url = new URL('https://api.openweathermap.org/data/2.5/forecast');
    url.search = new URLSearchParams({lat: location.latitude, lon: location.longitude, units: 'metric', appid: apiKey});
    try {
      const result = await fetchImpl(url, {signal: AbortSignal.timeout(8000)});
      weather = result.ok ? summarizeWeather((await result.json()).list, from, to) : noWeather('provider_http_' + result.status);
    } catch {
      weather = noWeather('provider_unavailable');
    }
    const received = now();
    if (received >= midnight) weather = noWeather('retrieved_after_cutoff');
    weather.retrievedAt = new Date(received).toISOString();
  }
  return weather;
}
