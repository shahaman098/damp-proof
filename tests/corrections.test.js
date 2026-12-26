import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { humidityClassLimits } from '../src/thresholds.js';
import { analyseReading, counterfactual, minimumMoistureCut, surfaceSummary, saturationVapourPressure, vapourPressure } from '../src/physics.js';
import { diagnose } from '../src/diagnose.js';
import { weatherMap, attachWeather } from '../src/weather.js';

const base = { datetime: '2026-12-01T08:00:00Z', indoorTemp: 20, indoorRH: 60, wallTemp: 14, outdoorTemp: 8, outdoorRH: 93 };
const close = (a, b, epsilon = 1e-10) => assert.ok(Math.abs(a - b) <= epsilon, `${a} != ${b}`);
const passes = (rows, percent) => rows.every(r => counterfactual(r, { remaining: 1 - percent / 100 }).scenarioRH < 80);
function previousFloat(value) {
  const view = new DataView(new ArrayBuffer(8));
  view.setFloat64(0, value); view.setBigUint64(0, view.getBigUint64(0) - 1n);
  return view.getFloat64(0);
}

test('Francisco 2010 Table 1 / Figure 1: temperature-dependent class bounds, Pa converted to hPa', () => {
  for (const [outdoor, typical, high] of [[-10, 8.1, 10.8], [0, 8.1, 10.8], [5, 6.075, 8.1], [10, 4.05, 5.4], [19, .405, .54], [20, 0, 0], [25, 0, 0]]) {
    const limits = humidityClassLimits(outdoor);
    close(limits.typicalHPa, typical); close(limits.highHPa, high);
    assert.equal(limits.meaningful, outdoor < 18);
  }
  for (const bad of [null, undefined, NaN, Infinity, '8', -46, 61]) assert.equal(humidityClassLimits(bad), null);
});
test('classification includes class 3 upper bound and excludes class 4 equality from high', () => {
  const atExcess = excess => analyseReading({ ...base, indoorRH: 100 * (vapourPressure(base.outdoorTemp, base.outdoorRH) + excess) / saturationVapourPressure(20) });
  const limits = humidityClassLimits(8);
  assert.equal(atExcess(limits.typicalHPa - 1e-9).moistureClass, 'typical');
  assert.equal(atExcess(limits.typicalHPa + 1e-9).moistureClass, 'between');
  assert.equal(atExcess(limits.highHPa - 1e-9).moistureClass, 'between');
  assert.equal(atExcess(limits.highHPa + 1e-9).moistureClass, 'high');
});
test('warm outdoor hours cannot trigger high class from a near-zero bound', () => {
  for (const temp of [18, 19.9, 20, 25]) {
    const row = { ...base, outdoorTemp: temp, outdoorRH: 30, indoorRH: 90 };
    assert.equal(analyseReading(row).moistureClass, 'unavailable');
    assert.equal(counterfactual(row, { typical: true }).scenarioRH, null);
    assert.ok(Number.isFinite(counterfactual(row, { remaining: 0 }).scenarioRH));
    const result = diagnose([row, row, row]);
    assert.equal(result.counts.highMoisture, 0);
    assert.ok(result.unknown.some(s => s.includes('near 20°C')));
  }
});
test('exact cut solves the worst reading; preceding representable percent fails strict comparison', () => {
  const rows = [base, { ...base, indoorRH: 63 }, { ...base, wallTemp: 13.5 }];
  const result = minimumMoistureCut(rows);
  const boundary = Math.max(...rows.map(r => {
    const a = analyseReading(r);
    return 100 * (a.indoorPressure - .8 * saturationVapourPressure(r.wallTemp)) / a.moistureExcess;
  }));
  assert.equal(result.status, 'possible'); close(result.boundaryPercent, boundary);
  assert.ok(passes(rows, result.cutPercent));
  assert.ok(!passes(rows, previousFloat(result.cutPercent)));
  assert.deepEqual(minimumMoistureCut([...rows].reverse()), result);
});
test('cut: zero needed, impossible, zero added moisture equality, and missing data stay distinct', () => {
  assert.equal(minimumMoistureCut([{ ...base, wallTemp: 20 }]).cutPercent, 0);
  assert.equal(minimumMoistureCut([{ ...base, wallTemp: 5 }]).status, 'impossible');
  const equality = { ...base, indoorTemp: 20, indoorRH: 90, wallTemp: 10, outdoorTemp: 10, outdoorRH: 80 };
  close(counterfactual(equality, { remaining: 0 }).scenarioRH, 80);
  assert.equal(minimumMoistureCut([equality]).status, 'impossible');
  const noExcess = { ...base, indoorRH: 80, wallTemp: 20, outdoorTemp: 20, outdoorRH: 80 };
  assert.equal(minimumMoistureCut([noExcess]).status, 'impossible');
  assert.equal(minimumMoistureCut([{ ...noExcess, indoorRH: 50 }]).cutPercent, 0);
  for (const rows of [[], [{ ...base, wallTemp: null }], [{ ...base, outdoorRH: null }]]) assert.equal(minimumMoistureCut(rows).status, 'unavailable');
  const partial = minimumMoistureCut([base, { ...base, wallTemp: null }]);
  assert.equal(partial.modelled, 1); assert.equal(partial.missing, 1);
});
test('at exactly 80% with reducible excess requires a positive, strictly passing cut', () => {
  const row = { ...base, wallTemp: 20, indoorRH: 80 };
  assert.equal(analyseReading(row).surfaceRH, 80);
  const result = minimumMoistureCut([row]);
  assert.ok(result.cutPercent > 0);
  assert.ok(passes([row], result.cutPercent));
  assert.ok(!passes([row], previousFloat(result.cutPercent)));
});
test('analytic cut agrees with independent 0.1% brute force across varied climates', () => {
  for (const outdoor of [-5, 0, 8, 17, 20]) for (const indoorRH of [20, 40, 60, 80, 100]) {
    const rows = [0, 2, 4].map(delta => ({ ...base, outdoorTemp: outdoor, indoorRH, wallTemp: 10 + delta, outdoorRH: 80 }));
    const result = minimumMoistureCut(rows);
    // Independent direct physics, not the cut function or counterfactual implementation.
    let brute = null;
    for (let tenth = 0; tenth <= 1000; tenth++) {
      const cut = tenth / 1000;
      if (rows.every(r => {
        const inside = vapourPressure(r.indoorTemp, r.indoorRH);
        const outside = vapourPressure(r.outdoorTemp, r.outdoorRH);
        return 100 * (inside - Math.max(0, inside - outside) * cut) / saturationVapourPressure(r.wallTemp) < 80;
      })) { brute = tenth / 10; break; }
    }
    if (brute === null) assert.equal(result.status, 'impossible');
    else {
      assert.equal(result.status, 'possible');
      assert.ok(result.cutPercent <= brute + 1e-10);
      assert.ok(brute - result.cutPercent <= .1000000001);
      assert.ok(passes(rows, result.cutPercent));
    }
  }
});
test('sample average, share and period never imply a time-weighted monthly mean', () => {
  const rows = [{ ...base, wallTemp: 20 }, base, { ...base, datetime: '2026-12-03T20:00:00Z' }, { ...base, wallTemp: null }];
  const summary = surfaceSummary(rows);
  assert.equal(summary.count, 3); assert.equal(summary.atOrAbove, 2);
  close(summary.sharePercent, 200 / 3); close(summary.spanDays, 2.5);
  close(summary.meanRH, (60 + 2 * analyseReading(base).surfaceRH) / 3);
  assert.equal(summary.shortPeriod, true);
  assert.equal(surfaceSummary([base, { ...base, datetime: '2026-12-31T08:00:00Z' }]).shortPeriod, false);
  assert.equal(surfaceSummary([]).meanRH, null);
  assert.equal(surfaceSummary([{ ...base, datetime: 'invalid' }]).shortPeriod, true);
  const result = diagnose(rows);
  assert.ok(result.unknown.some(s => s.includes('monthly mean')));
  assert.ok(result.unknown.some(s => s.includes('less than about a month')));
});
test('honest Cold wall fixture: plausible factor, typical moisture, 82–92% surface RH, both remedies below 80%', async () => {
  const load = async name => JSON.parse(await readFile(new URL(`../data/${name}`, import.meta.url), 'utf8'));
  const examples = await load('examples.json');
  const rows = attachWeather(examples.cold.readings, weatherMap(await load('weather-so22-2026-12-01.json'), 'bundled', ''), { overwrite: true });
  for (const row of rows) {
    const a = analyseReading(row);
    assert.ok(a.factor >= .45 && a.factor <= .6);
    assert.ok(a.surfaceRH >= 82 && a.surfaceRH <= 92);
    assert.equal(a.moistureClass, 'typical');
    assert.ok(counterfactual(row, { remaining: 0 }).scenarioRH < 80);
    assert.ok(counterfactual(row, { warmerWall: true }).scenarioRH < 80);
  }
  const cut = minimumMoistureCut(rows);
  assert.ok(cut.cutPercent > 0 && cut.cutPercent < 100);
  assert.equal(diagnose(rows).code, 'wall');
});
