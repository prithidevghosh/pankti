// Operator batch job. Reads only issued bills and menu entries for the selected shop.
import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseArgs, promisify } from 'node:util';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { z } from 'zod';
import { connect } from '../server/db/mongo.mjs';
import { calendarFor, fetchContext } from './context.mjs';
import { indiaDay } from '../shared/menu-availability.mjs';

const run = promisify(execFile);
const script = fileURLToPath(new URL('./replay.py', import.meta.url));
const DAY = 86400000;

export async function publishLedger({ db, restaurant, asOf, python, contextOptions = {} }) {
  z.string().date().parse(asOf);
  if (asOf > indiaDay()) throw Error('Choose a completed service date.');
  const shop = await db.collection('restaurants').findOne({ _id: restaurant });
  if (!shop) throw Error('This restaurant does not exist in the selected database.');
  if (!shop.location) throw Error('Confirm the shop location in Profile before forecasting dine-in sales.');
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
  const created = {
    $gte: new Date(midnight - 83 * DAY).toISOString(),
    $lt: new Date(midnight + DAY).toISOString(),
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
  if (totals.size < 14) throw Error('At least 14 recorded dine-in service dates are required.');
  const csv = ['date,dish,quantity'];
  for (const date of [...totals.keys()].sort()) {
    for (const [dish, quantity] of [...totals.get(date)].sort(([a], [b]) => a.localeCompare(b, 'en')))
      csv.push(date + ',"' + dish.replaceAll('"', '""') + '",' + quantity);
  }
  const date = indiaDay(midnight + DAY);
  const cutoff = new Date(Math.min(Date.now(), midnight + DAY - 1)).toISOString();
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
  const future = await fetchContext({ ...contextOptions, location: shop.location, date, asOf: cutoff, serviceHours });
  const work = await mkdtemp(join(tmpdir(), 'pankti-ledger-'));
  try {
    const input = join(work, 'daily.csv');
    const output = join(work, 'next.json');
    await writeFile(input, csv.join('\n') + '\n', { mode: 0o600 });
    const contextPath = join(work, 'context.json');
    await writeFile(contextPath, JSON.stringify({ history, future }), { mode: 0o600 });
    await run(python, [script, '--next-only', '--input', input, '--output', output, '--as-of', asOf,
      '--context', contextPath, '--source', [shop.name, shop.city, 'Issued dine-in bills'].filter(Boolean).join(' · ')],
      { timeout: 10 * 60000 });
    const bytes = await readFile(output);
    const result = JSON.parse(bytes);
    const version = createHash('sha256').update(bytes).digest('hex');
    if (result.nextService?.date !== date || !result.nextService.dishes?.length)
      throw Error('The model did not return a forecast for the requested service.');
    const snapshots = db.collection('prep_forecasts');
    await snapshots.createIndex({ '_id.restaurant': 1, '_id.date': -1 });
    await snapshots.replaceOne({ _id: { restaurant, date } }, { ...result, version, channel: 'dine-in', contextKey }, { upsert: true });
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
