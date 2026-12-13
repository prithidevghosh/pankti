// Archive forecasts when the card or publisher sees them, before the target service.
import { calendarFor, stateCode } from './context.mjs';
import { serviceWeather } from '../shared/service-weather.mjs';
import { indiaDay } from '../shared/menu-availability.mjs';

const DAY = 86400000;
const hoursFor = shop => shop.serviceHours ?? {start: 0, end: 24};
function scope(shop) {
  const {latitude, longitude} = shop.location ?? {};
  const {start, end} = hoursFor(shop);
  return JSON.stringify([latitude, longitude, start, end]);
}

export async function archiveWeather(db, restaurant, shop, date, weather) {
  if (weather?.status !== 'available' || weather.provider !== 'OpenWeather') return;
  const issued = Date.parse(weather.retrievedAt);
  if (!Number.isFinite(issued) || issued >= Date.parse(date + 'T00:00:00+05:30')) return;
  const id = {restaurant, scope: scope(shop), date, issued: weather.retrievedAt};
  await db.collection('outlet_weather').updateOne({_id: id}, {$setOnInsert: {weather}}, {upsert: true});
  return true;
}

export function calendarWindow(region, first, last, asOf) {
  const rows = [];
  for (let t = Date.parse(first); t <= Date.parse(last); t += DAY) {
    const date = new Date(t).toISOString().slice(0, 10);
    const day = calendarFor(region, date, asOf);
    if (day.status === 'available') rows.push({date, known_at: day.knownAt, names: day.events.map(e => e.name)});
  }
  return rows;
}

export async function outletContext(db, restaurant, shop, first, target, originCutoff, now, readWeather = serviceWeather, live = false) {
  const today = now();
  const upcoming = indiaDay(today + DAY);
  const hours = hoursFor(shop);
  const region = shop.location?.region;
  const last = new Date(Date.parse(target) + 6 * DAY).toISOString().slice(0, 10);
  if (live) {
    // Each service date uses its own hours from the same issued provider bulletin.
    let bulletin;
    const fetchImpl = (...args) => {
      bulletin ??= fetch(...args).then(async response => {
        const data = response.ok ? await response.json() : null;
        return {ok:response.ok, status:response.status, json:async () => data};
      });
      return bulletin;
    };
    const dates = Array.from({length:7}, (_,i) => new Date(Date.parse(target) + i * DAY).toISOString().slice(0,10));
    const readings = await Promise.all(dates.map(date => readWeather({location:shop.location, serviceHours:hours,
      date, now, asOfMs:today, fetchImpl})));
    await Promise.all(readings.map((reading,i) => archiveWeather(db,restaurant,shop,dates[i],reading)));
    const asIssued = new Date(now()).toISOString();
    const days = calendarWindow(region, first, last, asIssued);
    const weather = readings.flatMap((reading, i) => reading.status === 'available' ? [{
      valid_date:dates[i], issued_at:reading.retrievedAt, rain_mm:reading.rainMm,
      temperature_c:reading.temperatureC, rain_probability:reading.rainProbability,
    }] : []);
    const contexts = Object.fromEntries(dates.map((date,i) => [date, {serviceHours:hours,
      calendar:calendarFor(region,date,asIssued),weather:readings[i]}]));
    return {settings:{...shop.forecastSettings, inputs_as_of:asIssued, dashboard_days:days, weather}, contexts, context:contexts[target]};
  }
  if (target === indiaDay(today) || target === upcoming || target === indiaDay(today - DAY)) {
    const fresh = await readWeather({location: shop.location, serviceHours: hours, date: upcoming, now, asOfMs: today});
    await archiveWeather(db, restaurant, shop, upcoming, fresh);
  }
  const archive = db.collection('outlet_weather');
  await archive.createIndex({'_id.restaurant': 1, '_id.scope': 1, '_id.date': 1, '_id.issued': 1});
  const cursor = archive.find({'_id.restaurant': restaurant, '_id.scope': scope(shop),
    '_id.date': {$gte: first, $lte: last}, '_id.issued': {$lte: originCutoff}, 'weather.provider': 'OpenWeather'}).sort({'_id.issued': 1});
  const saved = await cursor.toArray();
  const settings = shop.forecastSettings ?? {};
  const weather = saved.map(({_id, weather: w}) => ({
    valid_date: _id.date, issued_at: _id.issued, rain_mm: w.rainMm,
    temperature_c: w.temperatureC, rain_probability: w.rainProbability,
  }));
  return {
    settings: {...settings, state: stateCode(region) ?? settings.state, dashboard_days: calendarWindow(region, first, last, originCutoff),
      weather},
    context: {serviceHours: hours, calendar: calendarFor(region, target, originCutoff),
      weather: saved.filter(r => r._id.date === target).at(-1)?.weather ?? {status: 'unknown', reason: 'no_saved_outlet_forecast'}},
  };
}

export async function captureOutletForecasts(db, {now = Date.now, readWeather = serviceWeather} = {}) {
  const date = indiaDay(now() + DAY);
  const totals = {date, saved: 0, alreadySaved: 0, unavailable: 0};
  const archive = db.collection('outlet_weather');
  await archive.createIndex({'_id.restaurant': 1, '_id.scope': 1, '_id.date': 1, '_id.issued': 1});
  const shops = db.collection('restaurants').find({'location.latitude': {$type: 'number'}, 'location.longitude': {$type: 'number'}},
    {projection: {location: 1, serviceHours: 1}});
  for await (const shop of shops) {
    if (await archive.findOne({'_id.restaurant': shop._id, '_id.scope': scope(shop), '_id.date': date, 'weather.provider': 'OpenWeather'}, {projection: {_id: 1}})) {
      totals.alreadySaved++;
      continue;
    }
    const weather = await readWeather({location: shop.location, date, serviceHours: hoursFor(shop), now, asOfMs: now()});
    if (await archiveWeather(db, shop._id, shop, date, weather)) totals.saved++;
    else totals.unavailable++;
  }
  return totals;
}

export function startWeatherCapture(store) {
  let running;
  function tick() {
    const hour = new Date(Date.now() + 5.5 * 3600000).getUTCHours();
    if (!running && process.env.OPENWEATHER_API_KEY && hour >= 18) {
      running = store.captureOutletForecasts().catch(error => {
        console.error('Outlet weather capture failed', error.name);
      }).finally(() => { running = undefined; });
    }
  }
  const timer = setInterval(tick, 30 * 60000);
  timer.unref();
  tick();
  return async () => { clearInterval(timer); await running; };
}
