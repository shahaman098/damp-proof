import test from 'node:test';
import assert from 'node:assert/strict';
import { saturationVapourPressure, vapourPressure, absoluteHumidity, dewPoint, temperatureFactor, surfaceRelativeHumidity, analyseReading, counterfactual } from '../src/physics.js';

const close = (actual, expected, tolerance) => assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} should be within ${tolerance} of ${expected}`);
const reading = { datetime: '2026-12-03T08:00:00.000Z', indoorTemp: 20, indoorRH: 60, wallTemp: 12, outdoorTemp: 5, outdoorRH: 80 };

test('published Sensirion SHTxx rev.1.2 dew-point examples, p.1', () => {
  // https://irtf.ifa.hawaii.edu/~tcs3/tcs3/Misc/Dewpoint_Calculation_Humidity_Sensor_E.pdf
  close(dewPoint(25, 10), -8.77, 0.02);
  close(dewPoint(50, 90), 47.90, 0.02);
});
test('published Schöck surface example: 20°C/60% room, 15.3°C wall, about 80%', () => {
  // https://www.schoeck.com/en-gb/building-regulations
  close(surfaceRelativeHumidity(20, 60, 15.3), 80, 1);
});
test('Magnus normalisation at 0°C and ideal-gas density relation', () => {
  close(saturationVapourPressure(0), 6.112, 1e-12);
  close(vapourPressure(0, 50), 3.056, 1e-12);
  // Independent ideal gas calculation: molar mass 18.01528 g/mol, R 8.314462618.
  const expected = (vapourPressure(20, 50) * 100 * 18.01528) / (8.314462618 * 293.15);
  close(absoluteHumidity(20, 50), expected, 0.002);
});
test('0 and 100% humidity stay finite or explicitly unavailable', () => {
  assert.equal(vapourPressure(20, 0), 0);
  assert.equal(absoluteHumidity(20, 0), 0);
  assert.equal(dewPoint(20, 0), null);
  close(dewPoint(20, 100), 20, 1e-10);
  assert.equal(surfaceRelativeHumidity(20, 0, 10), 0);
  close(surfaceRelativeHumidity(20, 100, 20), 100, 1e-10);
});
test('invalid inputs never coerce null or strings to zero', () => {
  for (const bad of [null, undefined, NaN, Infinity, '20', -46, 61]) assert.equal(saturationVapourPressure(bad), null);
  for (const bad of [null, undefined, NaN, -1, 101, '60']) assert.equal(vapourPressure(20, bad), null);
  assert.equal(surfaceRelativeHumidity(20, 60, null), null);
  assert.equal(dewPoint(null, 50), null);
});
test('factor is unavailable at equal, close or reversed indoor/outdoor temperatures', () => {
  assert.equal(temperatureFactor(20, 20, 19), null);
  assert.equal(temperatureFactor(20, 19.9, 19), null);
  assert.equal(temperatureFactor(20, 16, 18), null);
  assert.equal(temperatureFactor(20, 25, 22), null);
  assert.equal(temperatureFactor(20, 5, null), null);
  close(temperatureFactor(20, 15, 18.75), 0.75, 1e-12);
});
test('supersaturated surface is not clamped; missing outdoor data do not remove wall RH', () => {
  assert.ok(surfaceRelativeHumidity(20, 80, 5) > 100);
  const row = analyseReading({ ...reading, outdoorTemp: null, outdoorRH: null });
  assert.equal(row.moistureExcess, null);
  assert.equal(row.factor, null);
  assert.ok(row.surfaceRH > 0);
});
test('absolute humidity excess and pressure excess are separate quantities', () => {
  const row = analyseReading(reading);
  close(row.absoluteHumidityExcess, row.indoorAH - row.outdoorAH, 1e-12);
  close(row.moistureExcess, row.indoorPressure - row.outdoorPressure, 1e-12);
  assert.notEqual(row.absoluteHumidityExcess, row.moistureExcess);
});
test('counterfactual endpoints and monotonic reduction use vapour pressure', () => {
  const original = counterfactual(reading);
  close(original.scenarioRH, original.surfaceRH, 1e-12);
  const zero = counterfactual(reading, { remaining: 0 });
  close(zero.scenarioRH, 100 * vapourPressure(5, 80) / saturationVapourPressure(12), 1e-12);
  let previous = original.scenarioRH;
  for (let percent = 99; percent >= 0; percent--) {
    const rh = counterfactual(reading, { remaining: percent / 100 }).scenarioRH;
    assert.ok(rh <= previous); previous = rh;
  }
  assert.throws(() => counterfactual(reading, { remaining: -1 }), RangeError);
});
test('no positive indoor excess: slider never increases moisture', () => {
  const dry = { ...reading, indoorRH: 10 };
  close(counterfactual(dry, { remaining: 0 }).scenarioRH, analyseReading(dry).surfaceRH, 1e-12);
  close(counterfactual(dry, { typical: true }).scenarioRH, analyseReading(dry).surfaceRH, 1e-12);
});
test('typical scenario caps excess and never increases it', () => {
  const high = counterfactual({ ...reading, indoorRH: 90 }, { typical: true });
  close(high.scenarioRH, 100 * (high.outdoorPressure + 8.1 * (1 - 5 / 20)) / saturationVapourPressure(high.wallTemp), 1e-12);
  const low = { ...reading, indoorRH: 35 };
  close(counterfactual(low, { typical: true }).scenarioRH, analyseReading(low).surfaceRH, 1e-12);
});
test('warmer wall reaches 0.75, never cools a wall, and skips ineligible gaps', () => {
  close(counterfactual(reading, { warmerWall: true }).scenarioWallTemp, 16.25, 1e-12);
  assert.equal(counterfactual({ ...reading, wallTemp: 19 }, { warmerWall: true }).scenarioWallTemp, 19);
  assert.equal(counterfactual({ ...reading, outdoorTemp: 19 }, { warmerWall: true }).scenarioWallTemp, 12);
  assert.equal(counterfactual({ ...reading, wallTemp: null }).scenarioRH, null);
  assert.equal(counterfactual({ ...reading, outdoorRH: null }).scenarioRH, null);
});
test('calculations do not mutate a reading', () => {
  const frozen = Object.freeze({ ...reading });
  counterfactual(frozen, { remaining: 0.5, warmerWall: true });
  assert.deepEqual(frozen, reading);
});
