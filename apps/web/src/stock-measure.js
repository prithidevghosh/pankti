import {stockDisplayMeasure} from '../../../shared/stock-display-measure.mjs';

const format = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 6 });
export function stockMeasure(quantity, unit) {
  const measure = stockDisplayMeasure(quantity,unit);
  return format.format(measure.quantity) + ' ' + measure.unit;
}
