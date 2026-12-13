const rupees = new Intl.NumberFormat('en-IN',{style:'currency',currency:'INR',maximumFractionDigits:0});

function prepSavings(estimate) {
  const net = estimate?.netPaise;
  return {
    estimatedNetRupees:Number.isFinite(net) ? Math.sign(net)*Math.round(Math.abs(net)/100) : null,
    estimatedNetMoneySaved:Number.isFinite(net) ? rupees.format(net/100) : null,
    estimatedIngredientSavings:Number.isFinite(estimate?.ingredientPaise) ? rupees.format(estimate.ingredientPaise/100) : null,
    estimatedProfitLost:Number.isFinite(estimate?.profitLostPaise) ? rupees.format(estimate.profitLostPaise/100) : null,
    comparison:'Forecast prep compared with usual prep for this service date.',
    comparableDays:estimate?.days ?? 0,
    unavailableReason:Number.isFinite(net) ? null : estimate
      ? 'Missing menu prices for this comparison.' : 'Insufficient comparable sales history.',
  };
}

// Project the selected Tomorrow’s Prep sheet into a compact, speakable tool result.
export function spokenForecastView({nextService, saved, version, orderCount, generatedAt, savings}, simulatedSales = false) {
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
    savings:prepSavings(savings?.estimate),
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
  if (measure === 'savings' || measure === 'savingsDetails') return {...source, ...data.savings};
  if (measure === 'overview') return {...source,totalPlannedPortions:data.totalPlannedPortions,
    leadingDish:data.mostExpected[0] ?? null};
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

// A single-amount request can be spoken directly once the agent has selected
// that measurement. Explanations and multi-part questions continue through the agent.
export function speakPrepSavings({date,savings}, language) {
  if (!['hi-IN','en-IN'].includes(language)) return null;
  const hi = language === 'hi-IN';
  const day = new Intl.DateTimeFormat(language,{day:'numeric',month:'long',timeZone:'UTC'}).format(new Date(date));
  const net = savings.estimatedNetRupees;
  if (net === null) {
    if (savings.comparableDays)
      return hi ? 'कुछ डिश के दाम नहीं मिले, इसलिए अभी बचत का अंदाज़ा नहीं है।' : 'Some dishes are missing prices, so I can’t estimate the savings yet.';
    return hi ? 'बचत का अंदाज़ा लगाने के लिए अभी पिछली बिक्री का रिकॉर्ड कम है।' : 'There isn’t enough sales history yet to estimate the savings.';
  }
  if (!net) return hi ? day+' को खर्च में कोई फ़र्क आने का अनुमान नहीं है।' : 'We expect no net savings on '+day+'.';
  const amount = new Intl.NumberFormat(language).format(Math.abs(net));
  if (hi) return net>0 ? day+' को करीब '+amount+' रुपये बच सकते हैं।' : day+' को करीब '+amount+' रुपये का नुकसान हो सकता है।';
  return net>0 ? 'You could save about ₹'+amount+' on '+day+'.' : 'The forecast suggests a net loss of about ₹'+amount+' on '+day+'.';
}
