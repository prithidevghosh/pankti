// Protected, read-only release check. The service sees only data before the held-out date.
import { gunzipSync } from 'node:zlib';
import { calendarWindow } from './outlet-context.mjs';
import { hostedForecast } from './hosted-runtime.mjs';

export async function productionCheck() {
  const asOf = '2024-03-31';
  const date = '2024-04-01';
  const encoded = process.env.PANKTI_FORECAST_CHECK_GZIP;
  if (!encoded) throw Error('The release-check dataset has not been provisioned.');
  const csv = gunzipSync(Buffer.from(encoded, 'base64'), { maxOutputLength: 64000 }).toString('utf8');
  const lines = csv.trim().split(/\r?\n/);
  const input = lines.filter((line, i) => i === 0 || line.slice(0, 10) <= asOf).join('\n');
  const actual = new Map(lines.filter(line => line.startsWith(date + ',')).map(line => {
    const [, item, quantity] = line.split(',');
    return [item, Number(quantity)];
  }));
  const settings = JSON.stringify({country:'IN', state:'MH',
    dashboard_days:calendarWindow('MH','2024-03-01',date,asOf+'T23:59:59+05:30')});
  const output = await hostedForecast({restaurant:'public-jalgaon',asOf,source:'Reconstructed Jalgaon sales',settings,input});
  const result = JSON.parse(output);
  if (result.nextService.date !== date || !result.nextService.dishes.length) throw Error('Unexpected forecast date or empty menu');
  const dishMethod = 'dish history matched to predicted outlet volume';
  if (!result.nextService.dishes.every(dish => dish.typicalMethod === dishMethod))
    throw Error('Expected volume-matched dish forecasts for the Jalgaon fixture');
  let absolute = 0, filled = 0, surplus = 0;
  for (const dish of result.nextService.dishes) {
    const y = actual.get(dish.itemId) ?? 0;
    absolute += Math.abs(y - dish.pointEstimate);
    filled += Math.min(y, dish.plans.balanced);
    surplus += Math.max(0, dish.plans.balanced - y);
  }
  return {model:result.model, revision:result.revision, dishMethod, date, dishes:result.nextService.dishes.length,
    mae:absolute/result.nextService.dishes.length, demand:[...actual.values()].reduce((a,b)=>a+b,0), filled, surplus};
}
