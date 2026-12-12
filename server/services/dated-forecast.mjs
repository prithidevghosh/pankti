import { indiaDay } from '../../shared/menu-availability.mjs';
import { sheetForDate } from './prep-date.mjs';

const dayMs = 86400000;
const mean = (sum, n) => Math.round(sum / n * 10) / 10;

// Use the published dish model when it covers the requested date. A bill may contain
// several dishes, so estimate order count independently from comparable service days.
export async function datedForecast(db, shop, date, now) {
  const cutoff = (shop.forecastCutoffHour ?? 4) * 3600000;
  const serviceToday = indiaDay(now - cutoff);
  const start = d => Date.parse(d + 'T00:00:00+05:30') + cutoff;
  const before = Math.min(start(date), start(serviceToday));
  const weekday = new Date(date).getUTCDay();
  const end = before - dayMs;
  const last = end - (new Date(indiaDay(end - cutoff)).getUTCDay() - weekday + 7) % 7 * dayMs;
  const windows = Array.from({length:8}, (_,i) => {
    const t = last - i * 7 * dayMs;
    return {created: {$gte:new Date(t).toISOString(), $lt:new Date(t + dayMs).toISOString()}};
  });
  const snapshot = await db.collection('prep_forecasts').findOne({
    '_id.restaurant':shop.id, '_id.date':{$lte:date}, 'nextService.asOf':{$lt:date},
  }, {sort:{'_id.date':-1}, projection:{nextService:1,version:1}});
  const samples = new Map(), sold = new Map();
  const bills = db.collection('bills').find({restaurant:shop.id, serviceChannel:'dine-in', $or:windows},
    {projection:{created:1,lines:1}});
  for await (const bill of bills) {
    const day = indiaDay(Date.parse(bill.created) - cutoff);
    samples.set(day,(samples.get(day) ?? 0) + 1);
    for (const l of bill.lines) {
      const record = sold.get(l.item) ?? {name:[l.name,l.variant].filter(Boolean).join(' · '),quantity:0};
      record.quantity += l.quantity;
      sold.set(l.item,record);
    }
  }
  const comparableDays = [...samples].sort().map(([date,orders])=>({date,orders}));
  const n = samples.size;
  const orderCount = n < 2 ? null : Math.round(comparableDays.reduce((s,d)=>s+d.orders,0)/n);
  let sheet;
  if (snapshot) {
    try { sheet = sheetForDate(snapshot.nextService, date); }
    catch (error) { if (error.status !== 422) throw error; }
  }
  const saved = sheet && await db.collection('prep_plans').findOne({
    _id:{restaurant:shop.id,version:snapshot.version,date,mode:'next'},
  }, {projection:{kitchen:1}});
  const dishes = sheet ? sheet.dishes.map(d => ({
    name:d.name, expectedPortions:d.expectedPortions ?? d.median,
    recommendedPortions:d.plans?.[saved?.kitchen?.policy ?? 'balanced'],
    savedPortions:saved?.kitchen?.portions?.[d.name] ?? null,
    low:d.low, high:d.high, method:d.typicalMethod ?? d.method,
    recentPortions:d.history?.filter(h=>Number.isFinite(h.portions)).slice(-4),
  })).filter(d=>Number.isFinite(d.expectedPortions)) : n < 2 ? [] : [...sold.values()].map(d=>({
    name:d.name, expectedPortions:mean(d.quantity,n), recordedPortions:d.quantity,
  }));
  dishes.sort((a,b)=>b.expectedPortions-a.expectedPortions || a.name.localeCompare(b.name));
  return {
    date,channel:'dine-in', demo:Boolean(shop.localSimulation), orderCount, comparableDays,
    orderBasis:'Rounded average bills per recorded service day across the previous eight matching weekdays. Days without recorded bills are excluded. At least two recorded days required.',
    dishBasis:sheet ? sheet.basis : n >= 2 ? 'Average portions sold across the same recorded weekdays, including zero for a dish on those days.' : 'Insufficient recorded history',
    asOf:snapshot?.nextService.asOf ?? null, dishes,
  };
}
