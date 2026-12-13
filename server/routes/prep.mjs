import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { indiaDay } from '../../shared/menu-availability.mjs';
import { calendarFor } from '../../forecast/context.mjs';
import { serviceWeather } from '../../shared/service-weather.mjs';
import { savingsWeek, swaadBenchmark } from '../services/prep-impact.mjs';
import { sheetForDate, assertForecastDate, lastForecastDate } from '../services/prep-date.mjs';
import { spokenForecastView } from '../services/dated-forecast.mjs';
import { httpError } from '../errors.mjs';

const snapshots = new Map();
async function loadReplay(file = 'prep-replay.json') {
  if (!snapshots.has(file)) {
    const path = file === 'prep-example.json' ? new URL('../prep-example.json', import.meta.url) : new URL('../prep-replay.json', import.meta.url);
    const bytes = await readFile(path).catch(() => {
      throw httpError(503, 'The prep example is unavailable. Generate the forecast snapshot first.');
    });
    snapshots.set(file, { ...JSON.parse(bytes), version: createHash('sha256').update(bytes).digest('hex') });
  }
  return snapshots.get(file);
}

const serviceSchema = z.object({
  event: z.string().trim().max(100),
  excluded: z.array(z.string().min(1).max(256)).max(100),
}).strict();
const portionMap = z.record(z.string(), z.number().finite().min(0).max(10000).multipleOf(0.25));
const kitchenPlan = z.object({
  date: z.string().date(),
  version: z.string().length(64),
  policy: z.enum(['lean', 'balanced', 'buffered']),
  portions: portionMap,
  costs: z.record(z.string(), z.number().int().min(0).max(100000000)),
  service: serviceSchema.optional(),
}).strict();

const changeSchema = z.object({
  date: z.string().date(),
  stage: z.enum(['original', 'revised', 'reveal']),
  service: serviceSchema.optional(),
  portions: portionMap.optional(),
}).strict();

function response(replay, day, stored) {
  const plan = stored && { original: stored.original, revised: stored.revised, revealed: stored.revealed, service: stored.service };
  // The blind plan must hide both actual quantities and the forecast ranking.
  const dishes = day.dishes.map(({ actual, name, method, median, baseline, low, high }) => ({
    name, ...(plan && { method, median, baseline, low, high }), ...(plan?.revealed && { actual }),
  }));
  if (!plan) dishes.sort((a, b) => a.name.localeCompare(b.name));
  return {
    source: replay.source, date: day.date, dates: replay.days.map(entry => entry.date),
    dishes, plan, ...(plan && {
      defaultMethod: replay.scorecard.defaultMethod, rangeQualified: replay.scorecard.rangeQualified,
    }),
    scorecard: plan?.revealed ? replay.scorecard : null,
  };
}

export function registerPrep(app, { store, requireRestaurant, readServiceWeather = serviceWeather, forecastOptions = {} }) {
  const now = forecastOptions.now ?? Date.now;
  const weatherCache = new Map();
  const refreshes = new Map();
  app.get('/api/prep/weather', async (req, res) => {
    const { id, location, city, serviceHours } = requireRestaurant(req);
    const date = indiaDay(now() + 86400000);
    const hours = serviceHours ?? { start: 0, end: 24 };
    const key = JSON.stringify([date, location?.latitude, location?.longitude, hours.start, hours.end]);
    const prev = weatherCache.get(id);
    let forecast = prev?.forecast;
    if (prev?.key !== key || prev.expires <= now()) {
      forecast = readServiceWeather({ location, date, serviceHours: hours, now, asOfMs: now() });
      const entry = { key, forecast, expires: now() + 15 * 60000 };
      weatherCache.set(id, entry);
      if (weatherCache.size > 500) weatherCache.delete(weatherCache.keys().next().value);
      try {
        const weather = await forecast;
        if (weather.status === 'available') await store.archiveWeather?.(id, {location, serviceHours}, date, weather);
        if (weather.status !== 'available') entry.expires = now() + 15000;
      } catch (err) {
        if (weatherCache.get(id) === entry) weatherCache.delete(id);
        throw err;
      }
    }
    res.json({ date, place: [city, location?.region].filter(Boolean).join(', '), weather: await forecast, calendar: calendarFor(location?.region, date, new Date(now()).toISOString()) });
  });

  async function nextContext(req, example = false, query = req.query) {
    const restaurant = requireRestaurant(req);
    const published = example ? null : await store.nextForecast(restaurant.id);
    if (!example && !published) throw httpError(409, 'Refresh to generate a forecast from your outlet’s dine-in sales.');
    const forecast = example ? await loadReplay('prep-example.json') : published;
    if (!forecast.nextService?.dishes?.length)
      throw httpError(503, 'Generate a next-service forecast before planning this service.');
    const { version, source } = forecast;
    const firstDate = forecast.nextService.date;
    const selected = query.date === undefined ? undefined : z.string().date().parse(query.date);
    const tomorrow = indiaDay(now() + 86400000);
    const date = selected ?? (published && query.upcoming === '1' && tomorrow > firstDate ? tomorrow : firstDate);
    if (published && query.upcoming === '1' && tomorrow > lastForecastDate(firstDate))
      throw httpError(409, 'Refresh to generate the next seven service dates.');
    const nextService = sheetForDate(forecast.nextService, date);
    const scorecard = date === firstDate ? forecast.scorecard : null;
    const swaad = published && restaurant.localSimulation?.id === 'local-swaad-all-20261212';
    const prices = swaad ? new Map(nextService.dishes.map(d => [d.itemId, 34700])) :
      new Map((published ? await store.menuFor(restaurant.id) : []).map(item => [item.id, item.price]));
    const week = savingsWeek(forecast.nextService,nextService,prices);
    const savings = { week, estimate:week.find(day=>day.date === date)?.estimate ?? null, benchmark:swaad ? swaadBenchmark(restaurant.localSimulation.shiftDays) : null,
      priceBasis:swaad ? '₹347 per portion' : 'current menu prices' };
    return {
      id: { restaurant: restaurant.id, version, date: nextService.date, mode: 'next' },
      view: { version, source, firstDate, earliestDate:published && tomorrow > firstDate ? tomorrow : firstDate, lastDate:lastForecastDate(firstDate), savings, nextService, orderCount: forecast.nextService.orderForecasts?.[date] ?? null, scorecard, generatedAt: published?.generatedAt ?? null, demo: !published },
    };
  }
  async function nextPlan(req, example = false, query = req.query) {
    const { id, view } = await nextContext(req, example, query);
    const stored = await store.prepPlan(id);
    return { ...view, saved: stored?.kitchen ?? null, locked: Boolean(stored?.outcome) };
  }
  app.get('/api/prep/next', async (req, res) => res.json(await nextPlan(req)));
  app.get('/api/prep/forecast', async (req, res) => {
    const tomorrow = indiaDay(now() + 86400000);
    const date = z.iso.date().parse(req.query.date ?? tomorrow);
    assertForecastDate(date, tomorrow);
    const record = await nextPlan(req, false, {date, upcoming:'1'});
    res.json(spokenForecastView(record, Boolean(requireRestaurant(req).localSimulation)));
  });
  app.get('/api/prep/example', async (req, res) => res.json(await nextPlan(req,true)));
  app.post('/api/prep/refresh', async (req, res) => {
    const { id, forecastCutoffHour = 4 } = requireRestaurant(req);
    const asOf = indiaDay((forecastOptions.now ?? Date.now)() - (24 + forecastCutoffHour) * 3600000);
    const firstService = indiaDay(now() + 86400000);
    if (req.query.date !== undefined) assertForecastDate(z.string().date().parse(req.query.date), firstService);
    const key = JSON.stringify([id, asOf, firstService]);
    const streaming = req.headers?.accept === 'application/x-ndjson';
    const send = event => {
      if (!res.destroyed && !res.writableEnded) res.write(JSON.stringify(event) + '\n');
    };
    if (streaming) {
      res.set({'Content-Type':'application/x-ndjson', 'Cache-Control':'no-store, no-transform', 'X-Accel-Buffering':'no'});
      res.flushHeaders();
    }
    let run = refreshes.get(key);
    if (!run) {
      run = {events:[], listeners:new Set()};
      const onProgress = (message, detail) => {
        const event = {type:'progress', message, ...detail};
        run.events.push(event);
        for (const listener of run.listeners) listener(event);
      };
      run.task = Promise.resolve().then(()=>store.refreshForecast(id, asOf, {readServiceWeather, ...forecastOptions, firstService, onProgress}))
        .finally(() => refreshes.delete(key));
      refreshes.set(key,run);
    }
    if (streaming) {
      run.events.forEach(send);
      run.listeners.add(send);
      res.once('close',()=>run.listeners.delete(send));
    }
    try {
      await run.task;
      weatherCache.delete(id);
      const record = await nextPlan(req);
      if (streaming) { send({type:'result', record}); res.end(); }
      else res.json(record);
    } catch (error) {
      if (!streaming) throw error;
      send({type:'error',message:error.status ? error.message : 'The forecast could not be completed.'});
      res.end();
    } finally { run.listeners.delete(send); }
  });
  async function savePlan(req, res, example = false) {
    const { id, view } = await nextContext(req, example);
    const { date, version, policy, portions, costs, service } = kitchenPlan.parse(req.body);
    if (date !== id.date || version !== id.version)
      throw httpError(409, 'A new forecast is available. Refresh before saving.');
    const names = view.nextService.dishes.map(dish => dish.name);
    if (Object.keys(portions).length !== names.length || !names.every(name => Object.hasOwn(portions, name)))
      throw httpError(400, 'Enter a portion count for every dish.');
    if (Object.keys(costs).some(name => !names.includes(name)))
      throw httpError(400, 'Enter ingredient costs for dishes on this menu.');
    const settings = service ?? { event: '', excluded: [] };
    settings.excluded = [...new Set(settings.excluded)].sort();
    if (settings.excluded.some(name => !names.includes(name) || portions[name] !== 0))
      throw httpError(400, 'Off-menu dishes must have zero planned portions.');
    const recommended = Object.fromEntries(view.nextService.dishes.map(dish => [dish.name, dish.plans[policy]]));
    const saved = { policy, portions, costs, service: settings, recommended };
    await store.saveKitchenPlan(id, saved, view.source, view.demo);
    res.json({ ...view, saved });
  }
  app.put('/api/prep/next', (req,res)=>savePlan(req,res));
  app.put('/api/prep/example', (req,res)=>savePlan(req,res,true));
  function logEntry(stored) {
    const { _id, kitchen, source, demo, savedAt, outcome } = stored;
    return { date: _id.date, version: _id.version, kitchen, source, demo, savedAt, outcome: outcome ?? null };
  }
  app.get('/api/prep/log', async (req, res) => {
    const restaurant = requireRestaurant(req);
    const items = await store.recentKitchenPlans(restaurant.id);
    res.json({ entries: items.map(logEntry) });
  });
  app.put('/api/prep/log', async (req, res) => {
    const restaurant = requireRestaurant(req);
    const { version, date, prepared, discarded } = z.object({
      version: z.string().length(64), date: z.string().date(), prepared: portionMap, discarded: portionMap,
    }).strict().parse(req.body);
    const id = { restaurant: restaurant.id, version, date, mode: 'next' };
    const stored = await store.prepPlan(id);
    if (!stored?.kitchen) throw httpError(404, 'Save the kitchen plan before logging service.');
    if (date > indiaDay()) throw httpError(409, 'Log portions after the service takes place.');
    const names = Object.keys(stored.kitchen.portions);
    if (Object.keys(prepared).length !== names.length || Object.keys(discarded).length !== names.length ||
        !names.every(name => Object.hasOwn(prepared, name) && Object.hasOwn(discarded, name) &&
          discarded[name] <= prepared[name]))
      throw httpError(400, 'Enter prepared and discarded portions for each dish. Discards cannot exceed prepared portions.');
    const item = await store.recordKitchenOutcome(id, stored.savedAt, { prepared, discarded, updatedAt: new Date() });
    if (!item) throw httpError(409, 'The kitchen plan changed. Refresh the log before saving.');
    res.json({ entry: logEntry(item) });
  });
  async function context(req, date) {
    const restaurant = requireRestaurant(req);
    const replay = await loadReplay();
    const day = date === undefined ? replay.days[0] : replay.days.find(entry => entry.date === date);
    if (!day) throw httpError(404, 'Choose an available replay date.');
    return { replay, day, id: { restaurant: restaurant.id, version: replay.version, date: day.date } };
  }
  app.get('/api/prep', async (req, res) => {
    const { replay, day, id } = await context(req, req.query.date);
    res.json(response(replay, day, await store.prepPlan(id)));
  });
  app.post('/api/prep/plan', async (req, res) => {
    const { date, stage, portions, service } = changeSchema.parse(req.body);
    const { replay, day, id } = await context(req, date);
    if (service && stage !== 'original') throw httpError(400, 'Service changes belong to the original plan.');
    let stored;
    if (stage === 'reveal') {
      if (portions !== undefined) throw httpError(400, 'Save the revised quantities before revealing sales.');
      stored = await store.revealPrepPlan(id);
      if (!stored?.revealed) throw httpError(409, 'Save both plans before revealing sales.');
    } else {
      const names = day.dishes.map(dish => dish.name);
      if (!portions || Object.keys(portions).length !== names.length || !names.every(name => Object.hasOwn(portions, name)))
        throw httpError(400, 'Enter portions for every dish on this menu.');
      if (stage === 'original') {
        const settings = service ?? { event: '', excluded: [] };
        if (settings.excluded.some(name => !names.includes(name) || portions[name] !== 0))
          throw httpError(400, 'Off-menu dishes must have zero planned portions.');
        settings.excluded = [...new Set(settings.excluded)].sort();
        stored = await store.startPrepPlan(id, portions, settings);
        if (!isDeepStrictEqual(stored.service, settings)) throw httpError(409, 'Service changes are already saved.');
      } else {
        const current = await store.prepPlan(id);
        if (current?.service?.excluded.some(name => portions[name] !== 0))
          throw httpError(400, 'Off-menu dishes must have zero planned portions.');
        stored = await store.revisePrepPlan(id, portions);
      }
      if (!isDeepStrictEqual(stored?.[stage], portions))
        throw httpError(409, 'This plan could not be saved. Reload the day to see the current decision.');
    }
    res.json(response(replay, day, stored));
  });
}
