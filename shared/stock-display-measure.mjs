// Keep stock in its ledger unit. Pick a kitchen-sized unit for display and speech.
export function stockDisplayMeasure(quantity, unit) {
  if (Math.abs(quantity) > 0 && Math.abs(quantity) < 1 && (unit === 'kg' || unit === 'L')) {
    return {quantity: quantity * 1000, unit: unit === 'kg' ? 'g' : 'ml'};
  }
  return {quantity, unit};
}
