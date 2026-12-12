import test from 'node:test';
import assert from 'node:assert/strict';
import { testDatabase } from './test-database.mjs';
import { archiveWeather, captureOutletForecasts, outletContext } from '../forecast/outlet-context.mjs';

test('daily capture is scoped by outlet, pin and service window, and only earlier forecasts reach the model', async t => {
  const {db} = await testDatabase(t);
  const target = '2026-10-25';
  const issued = '2026-10-24T13:30:00.000Z';
  const now = () => Date.parse(issued);
  const shop = {owner: 'qa', name: 'QA', city: 'Kolkata', qr: null, payee: null,
    location: {latitude: 22.53, longitude: 88.34, region: 'West Bengal'}, serviceHours: {start: 12, end: 21}};
  await db.collection('restaurants').insertMany([{_id:'a', ...shop}, {_id:'b', ...shop, owner:'qb'}, {_id:'c', ...shop, owner:'qc', location:null}]);
  const weather = {status:'available', provider:'OpenWeather', retrievedAt:issued, temperatureC:23, rainMm:2, rainProbability:0.4};
  const readWeather = async args => {
    assert.equal(args.date, target);
    assert.deepEqual(args.serviceHours, shop.serviceHours);
    return weather;
  };
  assert.equal((await captureOutletForecasts(db, {readWeather, now})).saved, 2);
  assert.equal((await captureOutletForecasts(db, {readWeather, now})).alreadySaved, 2);
  const replay = (id, profile, cutoff) => outletContext(db, id, profile, '2026-10-01', target, cutoff,
    () => Date.parse('2026-12-12T10:00:00Z'));
  const result = await replay('a', shop, '2026-10-24T18:30:00.000Z');
  assert.equal(result.settings.weather.length, 1);
  assert.equal(result.settings.weather[0].temperature_c, 23);
  assert.equal(result.settings.state, 'WB');
  assert.ok(result.context.calendar.events.some(e => e.name === 'Lakshmi Puja'));
  assert.equal(result.context.weather.retrievedAt, issued);
  assert.equal((await replay('a', shop, '2026-10-24T08:00:00.000Z')).settings.weather.length, 0);
  assert.equal((await replay('other', shop, issued)).settings.weather.length, 0);
  assert.equal((await replay('a', {...shop,serviceHours:{start:8,end:12}}, issued)).settings.weather.length, 0);
  await archiveWeather(db, 'a', shop, target, {...weather,retrievedAt:'2026-10-25T05:00:00Z'});
  await archiveWeather(db, 'other', shop, target, {...weather, provider: 'Imported'});
  const withUpload = await replay('other', {...shop, forecastSettings: {weather: [{rain_mm: 99}]}}, issued);
  assert.equal(withUpload.settings.weather.length, 0);
  assert.equal(await db.collection('outlet_weather').countDocuments(), 2);
});
