import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveIndiaRegion } from '../shared/resolve-india-region.mjs';
import { indiaRegions } from '../shared/india-regions.mjs';

test('geolocation pin resolves to the canonical calendar region for every state and UT', async () => {
  const pins = {
    'Andaman and Nicobar Islands': [11.6234, 92.7265], 'Andhra Pradesh': [16.5062, 80.6480],
    'Arunachal Pradesh': [27.0844, 93.6053], Assam: [26.1445, 91.7362], Bihar: [25.5941, 85.1376],
    Chandigarh: [30.7333, 76.7794], Chhattisgarh: [21.2514, 81.6296],
    'Dadra and Nagar Haveli and Daman and Diu': [20.7144, 70.9874], Delhi: [28.6139, 77.2090],
    Goa: [15.4909, 73.8278], Gujarat: [23.0225, 72.5714], Haryana: [28.4595, 77.0266],
    'Himachal Pradesh': [31.1048, 77.1734], 'Jammu and Kashmir': [34.0837, 74.7973],
    Jharkhand: [23.3441, 85.3096], Karnataka: [12.92476, 77.61568], Kerala: [8.5241, 76.9366],
    Ladakh: [34.1526, 77.5771], Lakshadweep: [10.5626, 72.6369], 'Madhya Pradesh': [23.2599, 77.4126],
    Maharashtra: [21.01, 75.56], Manipur: [24.8170, 93.9368], Meghalaya: [25.5788, 91.8933],
    Mizoram: [23.7271, 92.7176], Nagaland: [25.6751, 94.1086], Odisha: [20.2961, 85.8245],
    Puducherry: [11.9416, 79.8083], Punjab: [30.9010, 75.8573], Rajasthan: [26.9124, 75.7873],
    Sikkim: [27.3389, 88.6065], 'Tamil Nadu': [13.0827, 80.2707], Telangana: [17.3850, 78.4867],
    Tripura: [23.8315, 91.2868], 'Uttar Pradesh': [26.8467, 80.9462], Uttarakhand: [30.3165, 78.0322],
    'West Bengal': [22.57, 88.36],
  };
  assert.deepEqual(Object.keys(pins).sort(), [...indiaRegions].sort());
  for (const [region, [latitude, longitude]] of Object.entries(pins)) {
    assert.equal(await resolveIndiaRegion(latitude, longitude), region, region);
  }
});

test('disjoint territories retain their region; pins outside mapped land stay unmapped', async () => {
  assert.equal(await resolveIndiaRegion(11.701, 75.536), 'Puducherry'); // Mahe on the west coast.
  for (const [latitude, longitude] of [[20.3967, 72.832], [20.2766, 73.0083]]) {
    assert.equal(await resolveIndiaRegion(latitude, longitude), 'Dadra and Nagar Haveli and Daman and Diu');
  }
  for (const [latitude, longitude] of [[27.7172, 85.324], [16, 70], [NaN, 77], [13, Infinity], [0, 0]]) {
    assert.equal(await resolveIndiaRegion(latitude, longitude), null);
  }
});
