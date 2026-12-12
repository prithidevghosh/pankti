const format = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 6 });
export function stockMeasure(quantity, unit) {
  if (Math.abs(quantity) > 0 && Math.abs(quantity) < 1 && (unit === 'kg' || unit === 'L'))
    return format.format(quantity * 1000) + ' ' + (unit === 'kg' ? 'g' : 'ml');
  return format.format(quantity) + ' ' + unit;
}
