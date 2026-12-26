import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { normaliseOutcode, weatherRequests, weatherMap, attachWeather, fetchWeather } from '../src/weather.js';
import { diagnose } from '../src/diagnose.js';
import { counterfactual } from '../src/physics.js';

const row = datetime => ({ datetime, indoorTemp: 20, indoorRH: 60, wallTemp: 12, outdoorTemp: null, outdoorRH: null });
const now = new Date('2026-12-26T12:00:00Z');
const payload = { utc_offset_seconds: 0, hourly: { time: ['2026-12-03T08:00', '2026-12-03T09:00'], temperature_2m: [8, null], relative_humidity_2m: [90, 91] } };

test('outward codes are normalised; full codes and injection strings never pass', () => {
  assert.equal(normaliseOutcode(' so22 '), 'SO22'); assert.equal(normaliseOutcode('sw1a'), 'SW1A');
  for (const bad of ['SO22 4AB', 'SO224AB', 'https://x', '../SO22', '<script>', '', '123']) assert.throws(() => normaliseOutcode(bad));
});
test('old and recent dates route to archive and forecast, with explicit UTC dates', () => {
  const requests = weatherRequests([row('2026-12-20T08:00Z'), row('2026-12-25T08:00Z')], 51, -1, now);
  assert.equal(requests.length, 2);
  assert.match(requests[0].url, /^https:\/\/archive-api.open-meteo.com/);
  assert.match(requests[1].url, /^https:\/\/api.open-meteo.com/);
  for (const r of requests) { const url = new URL(r.url); assert.equal(url.searchParams.get('timezone'), 'UTC'); assert.ok(url.searchParams.get('start_date')); assert.ok(url.searchParams.get('end_date')); }
});
test('future dates, excessive span and empty requests fail visibly', () => {
  assert.throws(() => weatherRequests([row('2026-12-26T13:00Z')], 51, -1, now), /past readings/);
  assert.throws(() => weatherRequests([row('2026-10-01T08:00Z'), row('2026-12-01T08:00Z')], 51, -1, now), /31 days/);
  assert.throws(() => weatherRequests([], 51, -1, now), /Add readings/);
});
test('weather matches containing UTC hour and preserves manual data', () => {
  const map = weatherMap(payload);
  const result = attachWeather([row('2026-12-03T08:59:59Z'), { ...row('2026-12-03T08:30Z'), outdoorTemp: 0, outdoorRH: 0, weatherSource: 'manual' }, row('2026-12-03T09:00Z')], map);
  assert.equal(result[0].outdoorTemp, 8); assert.equal(result[0].weatherHour, '2026-12-03T08:00:00Z');
  assert.equal(result[1].outdoorTemp, 0); assert.equal(result[1].weatherSource, 'manual');
  assert.equal(result[2].outdoorTemp, null);
});
test('malformed weather payloads reject; null or invalid values stay missing', () => {
  assert.throws(() => weatherMap({})); assert.throws(() => weatherMap({ ...payload, utc_offset_seconds: 3600 }));
  assert.throws(() => weatherMap({ ...payload, hourly: { ...payload.hourly, temperature_2m: [] } }));
  assert.equal(weatherMap(payload).size, 1);
});
test('API failure does not alter readings or substitute values', async () => {
  const rows = [Object.freeze(row('2026-12-03T08:00Z'))];
  await assert.rejects(fetchWeather(rows, 'SO22', { now, fetcher: async () => { throw new Error('Offline'); } }), /Offline/);
  assert.equal(rows[0].outdoorTemp, null);
  let calls = 0;
  await assert.rejects(fetchWeather(rows, 'SO22 4AB', { now, fetcher: async () => { calls++; } }), /outward postcode/);
  assert.equal(calls, 0);
});
test('successful geocode and weather requests carry no indoor readings', async () => {
  const urls = [];
  const result = await fetchWeather([row('2026-12-03T08:20Z'), row('2026-12-03T09:20Z')], 'SO22', { now, fetcher: async url => {
    urls.push(url);
    return { ok: true, json: async () => url.includes('postcodes.io') ? { status: 200, result: { latitude: 51, longitude: -1 } } : payload };
  } });
  assert.equal(result.missing, 1); assert.equal(result.readings[0].outdoorTemp, 8);
  assert.equal(urls.length, 2); assert.ok(urls.every(url => !url.includes('indoor') && !url.includes('wallTemp')));
});
test('HTTP errors and failed outcode lookups are surfaced', async () => {
  await assert.rejects(fetchWeather([row('2026-12-03T08:00Z')], 'SO22', { now, fetcher: async () => ({ ok: false, status: 429 }) }), /429/);
  await assert.rejects(fetchWeather([row('2026-12-03T08:00Z')], 'SO22', { now, fetcher: async () => ({ ok: true, json: async () => ({ status: 404 }) }) }), /not found/);
});
test('real bundled weather has 168 complete UTC hours and recorded retrieval URL', async () => {
  const data = JSON.parse(await readFile(new URL('../data/weather-so22-2026-12-01.json', import.meta.url)));
  const provenance = JSON.parse(await readFile(new URL('../data/weather-so22-2026-12-01.provenance.json', import.meta.url)));
  assert.equal(weatherMap(data).size, 168);
  assert.equal(data.hourly.time[0], '2026-12-01T00:00'); assert.equal(data.hourly.time.at(-1), '2026-12-07T23:00');
  assert.equal(new URL(provenance.query_url).hostname, 'archive-api.open-meteo.com');
  assert.ok(Number.isFinite(Date.parse(provenance.downloaded_at)));
  assert.equal(provenance.outcode, 'SO22');
});
test('both offline examples produce their intended finding and counterfactual', async () => {
  const examples = JSON.parse(await readFile(new URL('../data/examples.json', import.meta.url)));
  const data = JSON.parse(await readFile(new URL('../data/weather-so22-2026-12-01.json', import.meta.url)));
  for (const [key, expected] of [['cold', 'wall'], ['steamy', 'moisture']]) {
    const rows = attachWeather(examples[key].readings, weatherMap(data, 'bundled'));
    assert.equal(diagnose(rows).code, expected);
    const zero = rows.map(r => counterfactual(r, { remaining: 0 }));
    assert.ok(zero.every(r => r.scenarioRH < 80));
    const typical = rows.map(r => counterfactual(r, { typical: true }));
    assert.ok(typical.every(r => key === 'cold' ? r.scenarioRH >= 80 : r.scenarioRH < 80));
  }
});
