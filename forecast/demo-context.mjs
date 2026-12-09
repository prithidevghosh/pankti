// Reconstruct only the inputs that were knowable for the published Jalgaon service dates.
import { calendarFor } from './context.mjs';

const records = [];
const dayMs = 86400000;
for (let time = Date.parse('2024-03-01T00:00:00Z'); time <= Date.parse('2024-04-02T00:00:00Z'); time += dayMs) {
  const date = new Date(time).toISOString().slice(0, 10);
  const cutoff = new Date(Date.parse(date + 'T00:00:00+05:30') - 1).toISOString();
  const calendar = await calendarFor('Maharashtra', date, cutoff);
  if (calendar.status !== 'available') throw Error('Missing Maharashtra calendar for ' + date);
  const names = calendar.events.map(event => event.name);
  records.push({
    date, asOf: cutoff,
    calendar,
    weather: { status: 'unknown', reason: 'No archived OpenWeather forecast for this service.' },
    features: {
      holiday: Number(names.length > 0), festival: names.join(' / ') || 'none',
      rain_mm: null, rain_probability: null, temperature_c: null,
    },
  });
}
console.log(JSON.stringify({ history: records.slice(0, -1), future: records.at(-1) }));
