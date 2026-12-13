// Project the selected Tomorrow’s Prep sheet into a compact, speakable tool result.
export function spokenForecastView({nextService, saved, version, orderCount, generatedAt}, simulatedSales = false) {
  const policy = saved?.policy ?? 'balanced';
  const excluded = new Set(saved?.service?.excluded);
  const dishes = nextService.dishes.map(d => ({
    name:d.name, expectedPortions:d.pointEstimate, recommendedPortions:d.plans[policy],
    plannedPortions:excluded.has(d.name) ? 0 : saved?.portions?.[d.name] ?? d.plans[policy],
    savedPortions:saved?.portions?.[d.name] ?? null, offMenu:excluded.has(d.name),
    low:d.low, high:d.high, method:d.method,
    recentPortions:d.history?.filter(h=>Number.isFinite(h.portions)).slice(-4),
  })).sort((a,b)=>b.expectedPortions-a.expectedPortions || a.name.localeCompare(b.name));
  const offered = dishes.filter(d=>!d.offMenu);
  const tiedAt = value => offered.filter(d=>d.expectedPortions===value).map(d=>d.name);
  return {date:nextService.date, version, generatedAt, channel:'dine-in', demo:false, simulatedSales,
    orderCount, orderBasis:'Chronos-2 median forecast from daily dine-in bill counts.',
    dishBasis:'Chronos-2 median forecast for each dish.', asOf:nextService.asOf, policy,
    totalPlannedPortions:offered.reduce((sum,d)=>sum+d.plannedPortions,0),
    mostExpected:tiedAt(offered[0]?.expectedPortions), leastExpected:tiedAt(offered.at(-1)?.expectedPortions),
    dishes};
}

// Give the speaker the measurements relevant to the question. A cook can deliberately
// plan more than the forecast, so these are separate views even for the same dish.
export function forecastMeasureView(data, measure) {
  const {date, asOf, simulatedSales, channel} = data;
  const source = {date, asOf, simulatedSales, channel};
  if (measure === 'orders') return {...source, orderCount:data.orderCount, basis:data.orderBasis};
  if (measure === 'demand') return {...source, basis:data.dishBasis,
    mostExpected:data.mostExpected, leastExpected:data.leastExpected,
    dishes:data.dishes.map(({name,expectedPortions,low,high,offMenu,recentPortions})=>
      ({name,expectedPortions,low,high,offMenu,recentPortions}))};
  if (measure === 'cook') return {...source, policy:data.policy, totalPlannedPortions:data.totalPlannedPortions,
    dishes:data.dishes.map(({name,plannedPortions,recommendedPortions,savedPortions,offMenu})=>
      ({name,plannedPortions,recommendedPortions,savedPortions,offMenu}))};
  return data;
}
