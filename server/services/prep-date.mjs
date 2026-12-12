import { httpError } from '../errors.mjs';

export const lastForecastDate = first => new Date(Date.parse(first) + 6 * 86400000).toISOString().slice(0,10);

export function assertForecastDate(date, first) {
  if (date < first || date > lastForecastDate(first))
    throw httpError(422, 'Choose a forecast date from ' + first + ' to ' + lastForecastDate(first) + '.');
}

export function sheetForDate(sheet, date = sheet.date) {
  assertForecastDate(date, sheet.date);
  if (sheet.engine !== 'Chronos-2') throw httpError(409, 'Refresh to generate a Chronos-2 forecast.');
  if (date === sheet.date) return { ...sheet, basis: 'next-service' };
  const rows = (sheet.forecasts ?? []).filter(row => row.target_date.slice(0,10) === date);
  const byId = new Map(rows.map(row => [row.item_id,row]));
  const dishes = sheet.dishes.flatMap(dish => {
    const row = byId.get(dish.itemId);
    if (row?.method_used !== 'Chronos-2' || ![row.q50, row.q90, row.recommended_portions, row.typical_portions ?? row.point_estimate].every(Number.isFinite)) return [];
    return [{ ...dish, baseline: row.q50, median: row.q50, pointEstimate: row.typical_portions ?? row.point_estimate,
      typicalMethod: row.typical_method ?? row.method_used, method: row.method_used, expectedPortions: row.expected_portions ?? null,
      low: row.q10, high: row.q90, autoOrderAllowed: row.auto_order_allowed,
      plans: { lean: Math.min(Math.ceil(row.q50),row.recommended_portions), balanced: row.recommended_portions,
        buffered: Math.ceil(Math.max(row.q90,row.recommended_portions)) } }];
  });
  if (!dishes.length) throw httpError(422,'No dish has enough history for the selected date.');
  return { date, asOf:sheet.asOf, channel:sheet.channel, dishes, context:sheet.contexts?.[date], basis:'model-horizon' };
}
