import { indiaDay } from '../../shared/menu-availability.mjs';
import { assertForecastDate, sheetForDate } from './prep-date.mjs';

export async function datedForecast(db, shop, date, now) {
  assertForecastDate(date, indiaDay(now + 86400000));
  const snapshot = await db.collection('prep_forecasts').findOne({
    '_id.restaurant':shop.id, '_id.date':{$lte:date}, 'nextService.asOf':{$lt:date},
    'nextService.engine':'Chronos-2',
  }, {sort:{'_id.date':-1}, projection:{nextService:1,version:1}});
  if (!snapshot) throw Object.assign(new Error('Refresh Tomorrow’s Prep to generate a Chronos-2 forecast.'), {status:409});
  const sheet = sheetForDate(snapshot.nextService, date);
  const saved = await db.collection('prep_plans').findOne({
    _id:{restaurant:shop.id,version:snapshot.version,date,mode:'next'},
  }, {projection:{kitchen:1}});
  const dishes = sheet.dishes.map(d => ({
    name:d.name, expectedPortions:d.pointEstimate,
    recommendedPortions:d.plans?.[saved?.kitchen?.policy ?? 'balanced'],
    savedPortions:saved?.kitchen?.portions?.[d.name] ?? null,
    low:d.low, high:d.high, method:d.method,
    recentPortions:d.history?.filter(h=>Number.isFinite(h.portions)).slice(-4),
  })).filter(d=>Number.isFinite(d.expectedPortions));
  dishes.sort((a,b)=>b.expectedPortions-a.expectedPortions || a.name.localeCompare(b.name));
  return {date,channel:'dine-in',demo:Boolean(shop.localSimulation),
    orderCount:snapshot.nextService.orderForecasts?.[date] ?? null,
    orderBasis:'Chronos-2 median forecast from daily dine-in bill counts.',
    dishBasis:'Chronos-2 median forecast for each dish.',asOf:sheet.asOf,dishes};
}
