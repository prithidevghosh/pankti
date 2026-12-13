// Shared by dashboard refresh and the operator command.
import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseArgs, promisify } from 'node:util';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { z } from 'zod';
import { httpError } from '../server/errors.mjs';
import { connect } from '../server/db/mongo.mjs';
import { indiaDay } from '../shared/menu-availability.mjs';

import { availabilityDays } from './availability.mjs';
import { outletContext } from './outlet-context.mjs';

const run = promisify(execFile);
const script = fileURLToPath(new URL('./service.py', import.meta.url));
const DAY = 86400000;

export async function publishLedger({ db, restaurant, asOf, python = process.env.PANKTI_FORECAST_PYTHON || 'python3', now = Date.now, readServiceWeather, firstService, onProgress = () => {} }) {
  z.string().date().parse(asOf);
  const started = now();

  const shop = await db.collection('restaurants').findOne({ _id: restaurant });
  if (!shop) throw Error('This restaurant does not exist in the selected database.');
  const cutoffHour = shop.forecastCutoffHour ?? 4;
  if (!Number.isInteger(cutoffHour) || cutoffHour < 0 || cutoffHour > 23) throw Error('Invalid business-day cutoff hour.');
  if (asOf > indiaDay(started - (24 + cutoffHour) * 3600000))
    throw httpError(422, 'Choose a completed business date.');
  onProgress("Reading menu and dine-in bills", {stage:"sales", firstService});
  const menu = await db.collection('menu').find({ restaurant }, { projection: { name: 1, variant: 1, category: 1 } }).toArray();
  const labels = new Map();
  const counts = new Map();
  for (const item of menu) {
    const name = [item.name, item.variant].filter(Boolean).join(' · ');
    labels.set(item._id, name);
    counts.set(name, (counts.get(name) || 0) + 1);
  }
  // An item keeps its quantity history across renames. Disambiguate matching display labels.
  for (const [id, label] of labels)
    if (counts.get(label) > 1) labels.set(id, label + ' (' + id + ')');

  const midnight = Date.parse(asOf + 'T00:00:00+05:30');
  const cutoff = new Date(Math.min(started, midnight + DAY + cutoffHour * 3600000 - 1)).toISOString();
  const created = {
    $gte: new Date(midnight - 8191 * DAY + cutoffHour * 3600000).toISOString(),
    $lte: cutoff,
  };
  const totals = new Map();
  const orders = new Map();
  const bills = db.collection('bills').find({ restaurant, created, serviceChannel: 'dine-in' }, {
    projection: { created: 1, 'lines.item': 1, 'lines.quantity': 1 },
  });
  for await (const bill of bills) {
    const date = indiaDay(Date.parse(bill.created) - cutoffHour * 3600000);
    orders.set(date, (orders.get(date) || 0) + 1);
    for (const line of bill.lines) {
      const label = labels.get(line.item);
      if (!label) continue;
      if (!totals.has(date)) totals.set(date, new Map());
      const day = totals.get(date);
      day.set(line.item, (day.get(line.item) || 0) + line.quantity);
    }
  }
  const days = [...totals.keys()].sort();
  if (days.length < 7) throw httpError(422, 'A shop forecast needs at least seven recorded service days.');
  const csv = ['date,dish,quantity'];
  for (const date of days) {
    for (const [dish, quantity] of [...totals.get(date)].sort(([a], [b]) => a.localeCompare(b, 'en')))
      csv.push(date + ',"' + dish.replaceAll('"', '""') + '",' + quantity);
  }
  const date = firstService ?? indiaDay(midnight + DAY);
  onProgress("Read " + days.length + " service days of dish sales", {stage:"sales", serviceDays:days.length, salesDates:days});
  const work = await mkdtemp(join(tmpdir(), 'pankti-ledger-'));
  try {
    const input = join(work, 'daily.csv');
    const output = join(work, 'next.json');
    await writeFile(input, csv.join('\n') + '\n', { mode: 0o600 });
    const orderPath = join(work, 'orders.csv');
    await writeFile(orderPath, ['date,orders', ...[...orders].map(([d,n]) => d + ',' + n)].join('\n'), { mode: 0o600 });
    const settings = join(work, 'settings.json');
    onProgress("Checking outlet weather and calendar coverage", {stage:"context"});
    const {settings: contextSettings, context, contexts} = await outletContext(db, restaurant, shop, days[0], date, cutoff, now, readServiceWeather, true);
    const calendarDays = contextSettings.dashboard_days.filter(day => day.date >= date).length;
    onProgress(calendarDays ? "Holiday calendar supplied for " + calendarDays + " forecast days" : "No outlet holiday calendar available for these dates");
    const weatherDays = Object.values(contexts).filter(day => day.weather.status === 'available').length;
    onProgress(weatherDays ? "OpenWeather supplied for " + weatherDays + " of 7 service dates" : "Weather unavailable for this run");
    const availability = await availabilityDays(db, restaurant, days[0], cutoff, cutoffHour);
    await writeFile(settings, JSON.stringify({ ...contextSettings, first_service:date, availability, cutoff: cutoffHour, labels: Object.fromEntries(labels), categories: Object.fromEntries(menu.filter(item => item.category).map(item => [item._id,item.category])) }), { mode: 0o600 });
    const source = [shop.name, shop.city, 'Issued dine-in bills'].filter(Boolean).join(' · ');
    if (availability.length) onProgress("Loaded menu availability records");
    const forecastDates = Object.entries(contexts).map(([date, {weather, calendar}]) => ({
      date, weather:weather.status === 'available' ? {
        temperatureC:weather.temperatureC, rainMm:weather.rainMm, rainProbability:weather.rainProbability,
      } : null,
      holidays:calendar.status === 'available' ? calendar.events.map(event=>event.name) : null,
    }));
    onProgress("Requesting seven days of dish predictions from Chronos-2", {stage:"model", forecastDates});
    let bytes;
    try {
      if (process.env.VERCEL === '1') {
        const { hostedForecast } = await import('./hosted-runtime.mjs');
        bytes = await hostedForecast({restaurant, asOf, source,
          input: await readFile(input), orders: await readFile(orderPath), settings: await readFile(settings)});
      } else {
        await run(python, [script, '--settings', settings, '--restaurant', restaurant, '--orders', orderPath, '--input', input, '--output', output, '--as-of', asOf,
      '--source', source],
        { timeout: 10 * 60000 });
        bytes = await readFile(output);
      }
    } catch (error) {
      if (error.stderr?.includes('No unconstrained dish history'))
        throw httpError(422, 'No dish has usable sales history after menu availability is applied.');
      if (error.killed) throw httpError(504, 'The forecast timed out. Try again.');
      if (error.code === 'ENOENT' || error.stderr?.includes('ModuleNotFoundError'))
        throw httpError(503, 'The forecasting runtime needs Python and the Chronos-2 dependencies. Check PANKTI_FORECAST_PYTHON on the server.');
      throw httpError(503, 'Chronos-2 could not finish the forecast. Check that the server can load the model, then try again.');
    }
    const result = JSON.parse(bytes);
    if (result.nextService?.engine !== 'Chronos-2') throw Error('Unexpected forecast engine');
    onProgress('Chronos-2 returned predictions for ' + result.nextService.dishes.length + ' dishes', {stage:'model', dishes:result.nextService.dishes.length});
    result.nextService.contexts = contexts;
    result.nextService.context = context;
    const version = createHash('sha256').update(JSON.stringify(result)).digest('hex');
    if (result.nextService?.date === date && !result.nextService.dishes?.length)
      throw httpError(422, 'The current menu needs an item with seven open days of sales history.');
    if (result.nextService?.date !== date)
      throw Error('The model did not return a forecast for the requested service.');
    onProgress("Saving the kitchen forecast", {stage:"saving"});
    const snapshots = db.collection('prep_forecasts');
    await snapshots.createIndex({ '_id.restaurant': 1, '_id.date': -1 });
    const id = { restaurant, date };
    const runStartedAt = new Date(started).toISOString();
    try {
      // A slower overlapping run must never roll the shop back to an earlier input cutoff.
      await snapshots.replaceOne({
        _id: id, $or: [{ runStartedAt: { $lte: runStartedAt } }, { runStartedAt: { $exists: false } }],
      }, { ...result, version, channel: 'dine-in', runStartedAt, generatedAt: new Date(now()).toISOString() }, { upsert: true });
    } catch (error) {
      if (error.code !== 11000) throw error;
      const latest = await snapshots.findOne({ _id: id });
      if (!latest || latest.runStartedAt < runStartedAt) throw error;
      return { date, dishes: latest.nextService.dishes.length, version: latest.version };
    }
    return { date, dishes: result.nextService.dishes.length, version };
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { values } = parseArgs({ options: {
    restaurant: { type: 'string' }, 'as-of': { type: 'string' },
    database: { type: 'string' }, python: { type: 'string' },
  } });
  if (!values.restaurant || !values['as-of'])
    throw Error('Supply --restaurant <id> and --as-of YYYY-MM-DD after service closes.');
  const { db, client } = await connect(values.database);
  try {
    console.log(JSON.stringify(await publishLedger({
      db, restaurant: values.restaurant, asOf: values['as-of'], python: values.python,
    })));
  } finally {
    await client.close();
  }
}
