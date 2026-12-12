// The menu resets at IST midnight. Forecast service days start at the outlet's cutoff.
import { indiaDay } from '../shared/menu-availability.mjs';

const DAY = 86400000;
export async function availabilityDays(db, restaurant, first, cutoff, cutoffHour) {
  const until = Date.parse(cutoff) + 1;
  const last = indiaDay(until - 1);
  // Range over the compound document ID in its stored field order.
  const logs = db.collection('dish_availability').find({ _id: {
    $gte: { restaurant, day: first, item: '' },
    $lt: { restaurant, day: indiaDay(Date.parse(last + 'T00:00:00+05:30') + DAY), item: '' },
  } });
  const byDay = new Map();
  for await (const { _id: { item, day }, changes } of logs) {
    const midnight = Date.parse(day + 'T00:00:00+05:30');
    for (const [index, change] of changes.entries()) {
      const start = Date.parse(change.at);
      const next = changes[index + 1];
      const end = Math.min(midnight + DAY, until, next ? Date.parse(next.at) : until);
      for (let time = start; time < end;) {
        const date = indiaDay(time - cutoffHour * 3600000);
        if (date >= first) {
          if (!byDay.has(date)) byDay.set(date, new Map());
          const items = byDay.get(date);
          // A later restoration does not recover lost demand during the interruption.
          if (items.get(item) !== 'constrained')
            items.set(item, change.status === 'offered' ? 'offered' : 'constrained');
        }
        time = Date.parse(date + 'T00:00:00+05:30') + DAY + cutoffHour * 3600000;
      }
    }
  }
  return [...byDay].flatMap(([date, items]) => [...items].map(([item,status]) => ({date,item,status})));
}
