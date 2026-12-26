import { THRESHOLDS as T } from './thresholds.js';
import { hourKey } from './time.js';

export function normaliseOutcode(value) {
  const code = String(value).trim().toUpperCase();
  if (!/^(?:GIR|[A-PR-UWYZ][A-HK-Y]?\d[\dA-Z]?)$/.test(code)) throw new Error('Enter only an outward postcode, such as SO22 or SW1A. Do not enter a full postcode.');
  return code;
}

export function weatherRequests(readings, latitude, longitude, now = new Date()) {
  if (!readings.length) throw new Error('Add readings first.');
  const dates = [...new Set(readings.map(r => hourKey(r.datetime).slice(0, 10)))].sort();
  const today = now.toISOString().slice(0, 10);
  if (dates.at(-1) > today || readings.some(r => Date.parse(r.datetime) > now.getTime())) throw new Error('Weather matching is for past readings. Check any future dates or enter outdoor values yourself.');
  if ((Date.parse(dates.at(-1)) - Date.parse(dates[0])) / 86400000 > T.maxDateSpanDays) throw new Error(`Keep each weather request within ${T.maxDateSpanDays} days.`);
  const cutoff = new Date(Date.parse(today) - T.recentWeatherDays * 86400000).toISOString().slice(0, 10);
  return [['archive', dates.filter(d => d < cutoff)], ['forecast', dates.filter(d => d >= cutoff)]]
    .filter(([, days]) => days.length)
    .map(([source, days]) => {
      const url = new URL(source === 'archive' ? 'https://archive-api.open-meteo.com/v1/archive' : 'https://api.open-meteo.com/v1/forecast');
      url.search = new URLSearchParams({ latitude, longitude, start_date: days[0], end_date: days.at(-1), hourly: 'temperature_2m,relative_humidity_2m', timezone: 'UTC' });
      return { source, url: url.href };
    });
}

export function weatherMap(payload, source = 'Open-Meteo', url = '') {
  if (!payload?.hourly || payload.utc_offset_seconds !== 0) throw new Error('Weather response is missing hourly UTC data. Enter outdoor values yourself.');
  const { time, temperature_2m: temp, relative_humidity_2m: rh } = payload.hourly;
  if (!Array.isArray(time) || !Array.isArray(temp) || !Array.isArray(rh) || time.length !== temp.length || time.length !== rh.length) throw new Error('Weather returned incomplete hourly arrays.');
  const map = new Map();
  time.forEach((value, i) => {
    if (!Number.isFinite(temp[i]) || !Number.isFinite(rh[i]) || temp[i] < T.minTemperature || temp[i] > T.maxTemperature || rh[i] < T.minRH || rh[i] > T.maxRH) return;
    map.set(value.slice(0, 16), { outdoorTemp: temp[i], outdoorRH: rh[i], weatherSource: source, weatherURL: url, weatherHour: `${value.slice(0, 16)}:00Z` });
  });
  return map;
}

export function attachWeather(readings, map, { overwrite = false } = {}) {
  return readings.map(row => {
    if (!overwrite && row.outdoorTemp !== null && row.outdoorTemp !== undefined && row.outdoorRH !== null && row.outdoorRH !== undefined) return { ...row };
    return { ...row, ...(map.get(hourKey(row.datetime)) ?? {}) };
  });
}

async function getJSON(url, fetcher) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), T.requestTimeoutMs);
  try {
    const response = await fetcher(url, { signal: controller.signal, credentials: 'omit', referrerPolicy: 'no-referrer' });
    if (!response.ok) throw new Error(`Request failed (${response.status}).`);
    return await response.json();
  } finally { clearTimeout(timeout); }
}

export async function fetchWeather(readings, outcode, { fetcher = fetch, now = new Date() } = {}) {
  const code = normaliseOutcode(outcode);
  const geoURL = `https://api.postcodes.io/outcodes/${encodeURIComponent(code)}`;
  const geo = await getJSON(geoURL, fetcher);
  if (geo.status !== 200 || !Number.isFinite(geo.result?.latitude) || !Number.isFinite(geo.result?.longitude)) throw new Error('Outward postcode not found. Check the code or enter outdoor values yourself.');
  const requests = weatherRequests(readings, geo.result.latitude, geo.result.longitude, now);
  const map = new Map();
  // Commit only after all requests succeed; no half-labelled data on failure.
  for (const request of requests) {
    const payload = await getJSON(request.url, fetcher);
    for (const entry of weatherMap(payload, `Open-Meteo ${request.source}`, request.url)) map.set(...entry);
  }
  const result = attachWeather(readings, map);
  const missing = result.filter(r => r.outdoorTemp == null || r.outdoorRH == null).length;
  return { readings: result, missing, requests, outcode: code };
}
