// The published model stores one row per dish and target date. Outside that window,
// estimate a recurring weekday from recorded sales, keeping missing days out of the sample.
import { httpError } from '../errors.mjs';

function weekdayProjection(dish, date) {
  const weekday = new Date(date).getUTCDay();
  const observed = (dish.history ?? []).filter(day => Number.isFinite(day.portions));
  const matched = observed.filter(day => new Date(day.date).getUTCDay() === weekday);
  const values = (matched.length ? matched : observed).map(day => day.portions).sort((a,b) => a-b);
  if (!values.length) return null;
  const mean = values.reduce((sum, n) => sum + n, 0) / values.length;
  const upper = values[Math.ceil(values.length * .85) - 1];
  return { ...dish, baseline: mean, median: values[Math.floor((values.length - 1) / 2)],
    pointEstimate: mean, expectedPortions: mean, method: 'Historical weekday estimate',
    typicalMethod: matched.length ? 'Mean for matching weekdays' : 'Mean for recorded services',
    low: null, high: null, autoOrderAllowed: false,
    plans: { lean: Math.floor(mean), balanced: Math.round(mean), buffered: Math.ceil(Math.max(mean, upper)) } };
}

export function sheetForDate(sheet, date = sheet.date) {
  if (date < sheet.date) throw httpError(422, 'Choose a service on or after ' + sheet.date + '.');
  if (date === sheet.date) return { ...sheet, basis: 'next-service' };
  const rows = (sheet.forecasts ?? []).filter(row => row.target_date.slice(0,10) === date);
  const byId = new Map(rows.map(row => [row.item_id,row]));
  const dishes = rows.length ? sheet.dishes.flatMap(dish => {
    const row = byId.get(dish.itemId);
    if (!row || ![row.q50, row.q90, row.recommended_portions, row.typical_portions ?? row.point_estimate].every(Number.isFinite)) return [];
    return [{ ...dish, baseline: row.q50, median: row.q50, pointEstimate: row.typical_portions ?? row.point_estimate,
      typicalMethod: row.typical_method ?? row.method_used, method: row.method_used, expectedPortions: row.expected_portions ?? null,
      low: row.q10, high: row.q90, autoOrderAllowed: row.auto_order_allowed,
      plans: { lean: Math.min(Math.ceil(row.q50),row.recommended_portions), balanced: row.recommended_portions,
        buffered: Math.ceil(Math.max(row.q90,row.recommended_portions)) } }];
  }) : sheet.dishes.map(dish => weekdayProjection(dish, date)).filter(Boolean);
  if (!dishes.length) throw httpError(422,'No dish has enough history for the selected date.');
  return { date, asOf:sheet.asOf, channel:sheet.channel, dishes, basis:rows.length ? 'model-horizon' : 'weekday-outlook' };
}
