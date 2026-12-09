// Known-at-forecast-time inputs for Indian restaurant services.
import { readFileSync } from 'node:fs';

const HOUR = 3_600_000;
const GAZETTE = 'https://maharashtra.gov.in/site/Upload/pdf/Public_Holidays_2024.pdf';
const BENGAL = 'https://finance.wb.gov.in/writereaddata/4188-F%28P2%29.pdf';
const yearly = new Map();
const codes = {
  AN: 'andaman-and-nicobar-islands', AP: 'andhra-pradesh', AR: 'arunachal-pradesh',
  AS: 'assam', BR: 'bihar', CH: 'chandigarh', CG: 'chhattisgarh', CT: 'chhattisgarh',
  DH: 'dadra-and-nagar-haveli-and-daman-and-diu', DL: 'delhi', GA: 'goa', GJ: 'gujarat',
  HR: 'haryana', HP: 'himachal-pradesh', JK: 'jammu-and-kashmir', JH: 'jharkhand',
  KA: 'karnataka', KL: 'kerala', LA: 'ladakh', LD: 'lakshadweep', MP: 'madhya-pradesh',
  MH: 'maharashtra', MN: 'manipur', ML: 'meghalaya', MZ: 'mizoram', NL: 'nagaland',
  OD: 'odisha', OR: 'odisha', PY: 'puducherry', PB: 'punjab', RJ: 'rajasthan', SK: 'sikkim',
  TN: 'tamil-nadu', TG: 'telangana', TS: 'telangana', TR: 'tripura', UP: 'uttar-pradesh',
  UK: 'uttarakhand', UT: 'uttarakhand', WB: 'west-bengal',
};
const bengalGazette = {
  '2026-10-18': 'Durga Puja, Maha Saptami', '2026-10-19': 'Durga Puja, Maha Ashtami',
  '2026-10-20': 'Durga Puja, Maha Navami', '2026-10-21': 'Durga Puja, Vijayadashami',
  '2026-10-25': 'Lakshmi Puja',
};
const maharashtra = {
  '2024-03-08': 'Mahashivratri',
  '2024-03-25': 'Holi (Second Day)',
  '2024-03-29': 'Good Friday',
};
function slug(region) {
  const value = String(region ?? '').trim();
  return codes[value.toUpperCase().replace(/^IN-/, '')] ??
    value.toLowerCase().replaceAll('&', 'and').replace(/\s+/g, '-');
}
function yearSnapshot(year) {
  if (!yearly.has(year)) {
    try {
      yearly.set(year, JSON.parse(readFileSync(new URL('./calendars/india-' + year + '.json', import.meta.url), 'utf8')));
    } catch (err) {
      if (err.code !== 'ENOENT') throw err;
      yearly.set(year, null);
    }
  }
  return yearly.get(year);
}
function timestamp(asOf) {
  return Date.parse(/^\d{4}-\d{2}-\d{2}$/.test(asOf) ? asOf + 'T23:59:59+05:30' : asOf);
}

export function calendarFor(region, date, asOf = new Date().toISOString()) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new TypeError('Expected ISO service date');
  const id = slug(region);
  const until = timestamp(asOf);
  if (!Number.isFinite(until)) throw new TypeError('Expected forecast cutoff');
  const unknown = {status: 'unknown', region: id, events: [], source: null, knownAt: null, reason: 'calendar_not_covered'};
  // This verified portion of the original gazette explicitly excludes the 1 April
  // bank-only closing day. It predates every origin in the Jalgaon experiment.
  if (id === 'maharashtra' && date >= '2024-03-01' && date <= '2024-04-02') {
    const knownAt = '2023-11-10T23:59:59+05:30';
    if (until < Date.parse(knownAt)) return {...unknown, reason: 'calendar_not_yet_published'};
    const events = maharashtra[date] ? [{name: maharashtra[date], type: 'Public holiday'}] : [];
    return {status: 'available', region: id, events, source: GAZETTE, knownAt};
  }
  const snapshot = yearSnapshot(date.slice(0, 4));
  const entry = snapshot?.regions.find(r => r.slug === id);
  if (!entry || entry.coverage !== 'published-list') return unknown;
  if (until < Date.parse(snapshot.retrievedAt)) {
    // Specific Bengal dates were published before this portal snapshot.
    const knownAt = '2025-11-27T23:59:59+05:30';
    if (id === 'west-bengal' && bengalGazette[date] && until >= Date.parse(knownAt))
      return {status: 'available', region: id, events: [{name: bengalGazette[date], type: 'Festival'}], source: BENGAL, knownAt};
    return {...unknown, reason: 'no_as_of_calendar_snapshot', source: entry.source};
  }
  const events = entry.events.filter(e => e.date === date).map(({name, type}) => ({name, type}));
  // The state notification lists these Sunday observances separately. The NIC
  // gazetted calendar lacks them, but these dates matter to a Sunday restaurant.
  if (id === 'west-bengal' && ['2026-10-18', '2026-10-25'].includes(date)) {
    const name = date === '2026-10-18' ? 'Durga Puja, Maha Saptami' : 'Lakshmi Puja';
    if (!events.some(e => e.name === name)) events.push({name, type: 'Festival on weekly holiday', source: BENGAL});
  }
  return {status: 'available', region: id, source: entry.source, knownAt: snapshot.retrievedAt, events};
}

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

export async function fetchContext({location, date, asOf = new Date().toISOString(),
  serviceHours = {start: 0, end: 24}, apiKey = process.env.OPENWEATHER_API_KEY,
  fetchImpl = globalThis.fetch, now = Date.now}) {
  const calendar = calendarFor(location?.region, date, asOf);
  const {start, end} = serviceHours;
  if (!validNumber(start, 0, 23.99) || !validNumber(end, 0, 24) || start === end)
    throw new TypeError('Provide distinct opening and closing hours for the service');
  const midnight = Date.parse(date + 'T00:00:00+05:30');
  const from = midnight + start * HOUR, to = midnight + (end > start ? end : end + 24) * HOUR;
  const requestedAt = now();
  let weather;
  if (!validNumber(location?.latitude, -90, 90) || !validNumber(location?.longitude, -180, 180)) {
    weather = noWeather('missing_location');
  } else if (Math.abs(timestamp(asOf) - requestedAt) > 5 * 60_000 || requestedAt >= midnight) {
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
  // A live provider reply may arrive seconds after the job starts. Record the
  // actual input vintage so a replay cannot use a reply before it was received.
  const vintage = weather.status === 'available' && Date.parse(weather.retrievedAt) > timestamp(asOf)
    ? weather.retrievedAt : asOf;
  return {date, asOf: vintage, serviceHours, weather, calendar, features: {
    holiday: calendar.status === 'available' ? Number(calendar.events.length > 0) : null,
    festival: calendar.status === 'available' ? calendar.events.map(e => e.name).join(' / ') || 'none' : null,
    rain_mm: weather.rainMm, rain_probability: weather.rainProbability, temperature_c: weather.temperatureC,
  }};
}
