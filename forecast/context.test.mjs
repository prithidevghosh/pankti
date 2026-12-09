import { strict as assert } from 'node:assert';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { calendarFor, fetchContext } from './context.mjs';
const snapshot = JSON.parse(readFileSync(new URL('./calendars/india-2026.json', import.meta.url)));
const cutoff = snapshot.retrievedAt;

test('national portal has an individually sourced, nonempty 2026 calendar for 36 distinct jurisdictions', () => {
  assert.equal(new Set(snapshot.regions.map(x => x.lgd)).size, 36);
  for (const region of snapshot.regions) {
    assert.equal(region.coverage, 'published-list');
    assert.ok(region.events.length > 0);
    for (const event of region.events) {
      const info = calendarFor(region.region, event.date, cutoff);
      assert.equal(info.status, 'available');
      assert.equal(info.source, 'https://www.india.gov.in/calendar/' + region.slug);
      assert.ok(info.events.some(({name}) => name === event.name));
    }
  }
});

test('Maharashtra gazette was available before 2024 service; bank closure is not a public holiday', () => {
  assert.equal(calendarFor('IN-MH', '2024-03-25', '2024-03-24').events[0].name, 'Holi (Second Day)');
  assert.deepEqual(calendarFor('IN-MH', '2024-04-01', '2024-03-31').events, []);
  assert.equal(calendarFor('IN-MH', '2024-03-25', '2023-01-01').status, 'unknown');
  assert.equal(calendarFor('Kerala', '2024-04-01', '2024-03-31').status, 'unknown');
  assert.equal(calendarFor('IN-MH', '2026-01-26', '2025-01-01').status, 'unknown');
});

test('official state calendar observes festivals over weekends and only in the appropriate region', () => {
  assert.ok(calendarFor('IN-WB', '2026-10-25', cutoff).events.some(e => e.name === 'Lakshmi Puja'));
  assert.ok(!calendarFor('IN-PB', '2026-10-25', cutoff).events.some(e => e.name === 'Lakshmi Puja'));
  assert.equal(calendarFor('Unknown', '2026-12-10', cutoff).status, 'unknown');
});

test('live forecast request uses coordinates and metric units, intersects UTC 3h slots with Indian service hours', async () => {
  const time = Date.parse('2026-12-09T16:00:00Z');
  const result = await fetchContext({location: {latitude: 19, longitude: 72, region: 'IN-MH'},
    date: '2026-12-10', asOf: new Date(time).toISOString(), now: () => time, apiKey: 'fake-test-value',
    serviceHours: {start: 9, end: 12}, fetchImpl: async url => {
      assert.equal(url.hostname, 'api.openweathermap.org');
      assert.equal(url.searchParams.get('lat'), '19');
      assert.equal(url.searchParams.get('lon'), '72');
      assert.equal(url.searchParams.get('units'), 'metric');
      assert.equal(url.searchParams.get('appid'), 'fake-test-value');
      const slot = (h, rain, temp, pop) => ({dt: Date.parse('2026-12-10T' + h + ':00:00Z') / 1000,
        rain: rain ? {'3h': rain} : undefined, main: {temp}, pop});
      return {ok:true, json: async () => ({list:[slot('03', 88, 90, 1), slot('06', 6, 20, 0.6), slot('09', 0, 26, 0)]})};
    }});
  assert.equal(result.weather.status, 'available');
  assert.equal(result.features.rain_mm, 5);
  assert.equal(result.features.temperature_c, 21);
  assert.equal(result.features.rain_probability, 0.6);
  assert.equal(result.calendar.status, 'available');
  assert.ok(!JSON.stringify(result).includes('fake-test-value'));
});

test('unavailable inputs stay unknown and a historical cutoff never queries current weather', async () => {
  const now = () => Date.parse('2026-12-09T16:00:00Z');
  const common = {location:{latitude:19,longitude:72,region:'Maharashtra'}, date:'2026-12-10',
    asOf:new Date(now()).toISOString(), now, apiKey:'', fetchImpl:async()=>{throw Error('unexpected');}};
  const missing = await fetchContext(common);
  assert.equal(missing.weather.reason, 'missing_api_key');
  assert.equal(missing.features.rain_mm, null);
  const past = await fetchContext({...common, date:'2024-03-25', asOf:'2024-03-24', apiKey:'fake'});
  assert.equal(past.weather.reason, 'historical_forecast_unavailable');
  assert.equal(past.features.holiday, 1);
  const badKey = await fetchContext({...common, apiKey:'fake', fetchImpl:async()=>({ok:false,status:401})});
  assert.equal(badKey.weather.reason, 'provider_http_401');
  const partial = await fetchContext({...common, apiKey:'fake', fetchImpl:async()=>({ok:true,json:async()=>({list:[]})})});
  assert.equal(partial.weather.reason, 'incomplete_service_window');
});

test('a late job or a slow request crossing Indian midnight cannot backdate the service-day weather', async () => {
  const midnight = Date.parse('2026-12-10T00:00:00+05:30');
  const common = {location:{latitude:19,longitude:72,region:'Maharashtra'}, date:'2026-12-10',
    asOf:new Date(midnight - 1).toISOString(), serviceHours:{start:12,end:21}, apiKey:'test-only'};
  let calls = 0;
  const fetchImpl = async () => { calls++; return {ok:true,json:async()=>({list:[]})}; };
  const lateJob = await fetchContext({...common, now: () => midnight + 120000, fetchImpl});
  assert.equal(calls, 0);
  assert.equal(lateJob.weather.reason, 'historical_forecast_unavailable');
  let tick = midnight - 5;
  const lateReply = await fetchContext({...common, now: () => (tick += 4), fetchImpl});
  assert.equal(calls, 1);
  assert.equal(lateReply.weather.reason, 'retrieved_after_cutoff');
  assert.equal(lateReply.features.rain_mm, null);
});
