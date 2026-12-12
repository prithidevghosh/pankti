// Known-at-forecast-time inputs for Indian restaurant services.
import { readFileSync } from 'node:fs';

import { serviceWeather } from '../shared/service-weather.mjs';
export { summarizeWeather } from '../shared/service-weather.mjs';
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
const kolkata2025 = {
  "2025-01-01": "New Year’s Day",
  "2025-01-06": "Prakash Purab of Guru Gobind Singh Ji",
  "2025-01-12": "Swami Vivekananda Jayanti",
  "2025-01-23": "Netaji Jayanti",
  "2025-01-26": "Republic Day",
  "2025-02-02": "Saraswati Puja",
  "2025-02-03": "Day after Saraswati Puja",
  "2025-02-12": "Guru Rabidas Jayanti",
  "2025-02-13": "Shab-e-Barat",
  "2025-02-14": "Thakur Panchanan Barma Jayanti",
  "2025-02-26": "Shivaratri",
  "2025-03-14": "Doljatra / Holi",
  "2025-03-15": "Day after Doljatra",
  "2025-03-27": "Shri Harichand Thakur Jayanti",
  "2025-03-31": "Eid-ul-Fitr"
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
export function stateCode(region) {
  const id = slug(region);
  return Object.keys(codes).find(code => codes[code] === id);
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
  if (id === 'west-bengal' && date >= '2025-01-01' && date <= '2025-03-31') {
    const amendment = date === '2025-02-13';
    const knownAt = amendment ? '2025-02-11T23:59:59+05:30' : '2024-12-31T23:59:59+05:30';
    if (until < Date.parse(knownAt)) return {...unknown, reason: 'calendar_not_yet_published'};
    const source = amendment ? 'https://wbbse.wb.gov.in/ReadWriteData/Notification/133838397478619849.pdf' :
      'https://finance.wb.gov.in/writereaddata/4712-F%28P2%29.pdf';
    return {status: 'available', region: id, source, knownAt,
      events: kolkata2025[date] ? [{name: kolkata2025[date], type: 'Listed observance'}] : []};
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

export async function fetchContext({location, date, asOf = new Date().toISOString(),
  serviceHours = {start: 0, end: 24}, apiKey = process.env.OPENWEATHER_API_KEY,
  fetchImpl = globalThis.fetch, now = Date.now}) {
  const calendar = calendarFor(location?.region, date, asOf);
  const weather = await serviceWeather({location, date, asOfMs:timestamp(asOf), serviceHours, apiKey, fetchImpl, now});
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
