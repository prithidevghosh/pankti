import swaadOutlets from './swaad-prep-comparison.json' with { type: 'json' };

import { sheetForDate, lastForecastDate } from './prep-date.mjs';

const average = values => values.reduce((sum, v) => sum + v, 0) / values.length;
const percentile85 = values => values.length ? [...values].sort((a,b)=>a-b)[Math.ceil((values.length-1)*.85)] : 0;
const rare = values => values.filter(n=>n===0).length > values.length/2;

export function impact(surplusAvoided, fewerServed, pricePaise) {
  const ingredientPaise = surplusAvoided * pricePaise * .32;
  const profitLostPaise = fewerServed * pricePaise * .68;
  return {surplusAvoided, fewerServed, kg:surplusAvoided * .3, ingredientPaise, profitLostPaise,
    lostSalesPaise:fewerServed * pricePaise, netPaise:ingredientPaise-profitLostPaise};
}

export function swaadBenchmark(shiftDays = 0) {
  const totals = Object.fromEntries(['habitServed','habitSurplus','forecastServed','forecastSurplus','habitSold','forecastSold']
    .map(k=>[k,swaadOutlets.reduce((sum,r)=>sum+r[k],0)]));
  const outlets = swaadOutlets.map(outlet => ({...outlet, ...impact(outlet.habitSurplus-outlet.forecastSurplus,outlet.habitServed-outlet.forecastServed,34700),serviceDates:outlet.serviceDates.map(date =>
    new Date(Date.parse(date) + shiftDays * 86400000).toISOString().slice(0,10))}));
  const through = outlets.flatMap(outlet => outlet.serviceDates).sort().at(-1);
  return {...totals,outlets,through,...impact(totals.habitSurplus-totals.forecastSurplus,totals.habitServed-totals.forecastServed,34700)};
}

// Estimate a future service by playing both fixed plans against observed sales on
// comparable weekdays. Each historical scenario uses exactly the same dishes for both plans.
export function serviceImpact(sheet, prices) {
  const weekday=new Date(sheet.date).getUTCDay();
  const errors=[[],[]], candidates=[];
  const dates=[...new Set(sheet.dishes.flatMap(d=>(d.history||[]).filter(v=>Number.isFinite(v.portions)).map(v=>v.date)))].sort();
  const calibrationDates=new Set(dates.slice(-28));
  for (const dish of sheet.dishes) {
    const price=prices.get(dish.itemId), forecast=dish.pointEstimate ?? dish.median ?? dish.baseline;
    if (!Number.isFinite(forecast)) continue;
    const samples=(dish.history||[]).filter(v=>Number.isFinite(v.portions)&&v.date<=sheet.asOf).sort((a,b)=>a.date.localeCompare(b.date));
    const past=[];
    for (const sample of samples) {
      if (past.length>=7 && calibrationDates.has(sample.date))
        errors[Number(rare(past))].push(sample.portions-average(past.slice(-7)));
      past.push(sample.portions);
    }
    if (past.length>=7) candidates.push({price, forecast, samples, point:average(past.slice(-7)), group:Number(rare(past))});
  }
  const buffers=errors.map(percentile85), dayTotals=new Map();
  let fullyPriced = true;
  for (const {price,forecast,samples,point,group} of candidates) {
    const habit=Math.ceil(Math.max(0,point+buffers[group]));
    for (const {date,portions} of samples) {
      if (new Date(date).getUTCDay()!==weekday) continue;
      const priced = Number.isFinite(price) && price > 0;
      if (!priced) fullyPriced = false;
      const row=impact(Math.max(0,habit-portions)-Math.max(0,forecast-portions),
        Math.min(habit,portions)-Math.min(forecast,portions),priced ? price : 0);
      const total=dayTotals.get(date)??{};
      for(const [k,v] of Object.entries(row)) total[k]=(total[k]??0)+v;
      dayTotals.set(date,total);
    }
  }
  if (!dayTotals.size) return null;
  const sums=[...dayTotals.values()];
  const result=Object.fromEntries(Object.keys(sums[0]).map(k=>[k,average(sums.map(row=>row[k]))]));
  if (!fullyPriced) for (const field of ['ingredientPaise','profitLostPaise','lostSalesPaise','netPaise']) result[field]=null;
  return {...result,days:sums.length};
}

export function savingsWeek(published, selected, prices) {
  const dayMs = 86400000;
  const target = new Date(selected.date);
  const monday = target.getTime() - ((target.getUTCDay() + 6) % 7) * dayMs;
  const week = [];
  for (let i = 0; i < 7; i++) {
    const date = new Date(monday + i * dayMs).toISOString().split('T')[0];
    if (date < published.date || date > lastForecastDate(published.date)) continue;
    let sheet;
    try {
      sheet = date === selected.date ? selected : sheetForDate(published, date);
    } catch (err) {
      if (err.status !== 422) throw err;
    }
    week.push({ date, estimate:sheet ? serviceImpact(sheet, prices) : null });
  }
  return week;
}
