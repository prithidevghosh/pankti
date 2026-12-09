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
import { calendarFor, fetchContext } from './context.mjs';
import { indiaDay } from '../shared/menu-availability.mjs';

const run = promisify(execFile);
const script = fileURLToPath(new URL('./replay.py', import.meta.url));
const DAY = 86400000;

export async function publishLedger({ db, restaurant, asOf, python = process.env.PANKTI_FORECAST_PYTHON || 'python3', now = Date.now, contextOptions = {} }) {
  z.string().date().parse(asOf);
  const started = now();
  if (asOf > indiaDay(started)) throw Error('Choose a completed service date.');
  const shop = await db.collection('restaurants').findOne({ _id: restaurant });
  if (!shop) throw Error('This restaurant does not exist in the selected database.');
  if (!shop.location) throw httpError(422, 'Confirm the shop location in Profile before forecasting dine-in sales.');
  const menu = await db.collection('menu').find({ restaurant }, { projection: { name: 1, variant: 1 } }).toArray();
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
  const cutoff = new Date(Math.min(started, midnight + DAY - 1)).toISOString();
  const created = {
    $gte: new Date(midnight - 83 * DAY).toISOString(),
    $lte: cutoff,
  };
  const totals = new Map();
  const bills = db.collection('bills').find({ restaurant, created, serviceChannel: 'dine-in' }, {
    projection: { created: 1, 'lines.item': 1, 'lines.quantity': 1 },
  });
  for await (const bill of bills) {
    const date = indiaDay(Date.parse(bill.created));
    for (const line of bill.lines) {
      const label = labels.get(line.item);
      if (!label) continue;
      if (!totals.has(date)) totals.set(date, new Map());
      const day = totals.get(date);
      day.set(label, (day.get(label) || 0) + line.quantity);
    }
  }
  const days = [...totals.keys()].sort();
  const recent = days.filter(day => day >= indiaDay(midnight - 20 * DAY));
  if (recent.length < 14 || recent.at(-1) < indiaDay(midnight - 2 * DAY))
    throw httpError(422, 'A shop forecast needs dine-in bills on 14 of the last 21 days, including a sale in the last 3 days. This shop has ' + recent.length + ' recorded days in that window.');
  const csv = ['date,dish,quantity'];
  for (const date of days) {
    for (const [dish, quantity] of [...totals.get(date)].sort(([a], [b]) => a.localeCompare(b, 'en')))
      csv.push(date + ',"' + dish.replaceAll('"', '""') + '",' + quantity);
  }
  const date = indiaDay(midnight + DAY);
  const serviceHours = shop.serviceHours || { start: 0, end: 24 };
  const contextKey = createHash('sha256').update(JSON.stringify([
    shop.location.latitude, shop.location.longitude, shop.location.region, serviceHours.start, serviceHours.end,
  ])).digest('hex');
  const forecasts = db.collection('prep_forecasts');
  const previous = await forecasts.find({
    '_id.restaurant': restaurant, '_id.date': { $gte: indiaDay(midnight - 83 * DAY), $lte: asOf },
    contextKey, channel: 'dine-in',
  }, { projection: { 'nextService.context': 1 } }).toArray();
  const storedContexts = new Map(previous.flatMap(row => {
    const ctx = row.nextService?.context;
    return ctx ? [[ctx.date, ctx]] : [];
  }));
  const history = [];
  for (let day = midnight - 83 * DAY; day <= midnight; day += DAY) {
    const dayLabel = indiaDay(day);
    const origin = new Date(day - 1).toISOString();
    const saved = storedContexts.get(dayLabel);
    if (saved && Date.parse(saved.asOf) <= day - 1) {
      history.push(saved);
    } else {
      const calendar = await calendarFor(shop.location.region, dayLabel, origin);
      history.push({ date: dayLabel, asOf: origin, calendar, features: {
        holiday: calendar.status === 'available' ? Number(calendar.events.length > 0) : null,
        festival: calendar.status === 'available' ? calendar.events.map(event => event.name).join(' / ') || 'none' : null,
        rain_mm: null, rain_probability: null, temperature_c: null,
      } });
    }
  }
  const future = await fetchContext({ now, ...contextOptions, location: shop.location, date, asOf: cutoff, serviceHours });
  const work = await mkdtemp(join(tmpdir(), 'pankti-ledger-'));
  try {
    const input = join(work, 'daily.csv');
    const output = join(work, 'next.json');
    await writeFile(input, csv.join('\n') + '\n', { mode: 0o600 });
    const contextPath = join(work, 'context.json');
    await writeFile(contextPath, JSON.stringify({ history, future }), { mode: 0o600 });
    try {
      await run(python, [script, '--next-only', '--input', input, '--output', output, '--as-of', asOf,
      '--context', contextPath, '--source', [shop.name, shop.city, 'Issued dine-in bills'].filter(Boolean).join(' · ')],
        { timeout: 10 * 60000 });
    } catch (error) {
      if (error.killed) throw httpError(504, 'The forecast timed out. Try again.');
      if (error.code === 'ENOENT' || error.stderr?.includes('ModuleNotFoundError'))
        throw httpError(503, 'The forecasting runtime needs Python and the Chronos-2 dependencies. Check PANKTI_FORECAST_PYTHON on the server.');
      throw httpError(503, 'Chronos-2 could not finish the forecast. Check that the server can load the model, then try again.');
    }
    const bytes = await readFile(output);
    const result = JSON.parse(bytes);
    const version = createHash('sha256').update(bytes).digest('hex');
    if (result.nextService?.date !== date || !result.nextService.dishes?.length)
      throw Error('The model did not return a forecast for the requested service.');
    const snapshots = db.collection('prep_forecasts');
    await snapshots.createIndex({ '_id.restaurant': 1, '_id.date': -1 });
    const id = { restaurant, date };
    const runStartedAt = new Date(started).toISOString();
    try {
      // A slower overlapping run must never roll the shop back to an earlier input cutoff.
      await snapshots.replaceOne({
        _id: id, $or: [{ runStartedAt: { $lte: runStartedAt } }, { runStartedAt: { $exists: false } }],
      }, { ...result, version, channel: 'dine-in', contextKey, runStartedAt, generatedAt: new Date(now()).toISOString() }, { upsert: true });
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
    database: { type: 'string' }, python: { type: 'string', default: 'python3' },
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
