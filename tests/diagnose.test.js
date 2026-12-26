import test from 'node:test';
import assert from 'node:assert/strict';
import { diagnose, FINDINGS } from '../src/diagnose.js';

const base = { indoorTemp: 20, indoorRH: 50, wallTemp: 18, outdoorTemp: 8, outdoorRH: 95 };
const readings = (changes = {}, count = 4) => Array.from({ length: count }, (_, i) => ({ ...base, datetime: `2026-12-0${i + 1}T08:00:00.000Z`, ...changes }));

for (const [name, changes, code] of [
  ['high moisture with warm wall', { indoorRH: 85 }, 'moisture'],
  ['cold wall with moderate excess', { indoorRH: 60, wallTemp: 14 }, 'wall'],
  ['both high moisture and cold wall', { indoorRH: 85, wallTemp: 9.5 }, 'both'],
  ['wet wall not explained by complete readings', {}, 'leak'],
  ['missing outdoor data', { outdoorTemp: null, outdoorRH: null }, 'unknown']
]) test(`finding: ${name}`, () => {
  const result = diagnose(readings(changes));
  assert.equal(result.code, code); assert.equal(result.finding, FINDINGS[code]);
  assert.match(result.statement, /points to/);
  assert.ok(result.support.length && result.against.length && result.unknown.length);
  assert.equal(result.readings.length, 4);
  assert.doesNotMatch(JSON.stringify(result), /proves|tenant.s fault|landlord.s fault/i);
});
test('too few readings and empty input give not enough to say', () => {
  assert.equal(diagnose([]).code, 'unknown');
  assert.equal(diagnose(readings({ indoorRH: 90, wallTemp: 8 }, 2)).code, 'unknown');
});
test('missing wall always explains inability to judge wall, but air can still be assessed', () => {
  const result = diagnose(readings({ indoorRH: 90, wallTemp: null }));
  assert.equal(result.code, 'moisture');
  assert.ok(result.unknown.some(s => s.includes('cannot judge the wall')));
  assert.equal(result.counts.coldWall, 0);
  assert.equal(diagnose(readings({ wallTemp: null })).code, 'unknown');
});
test('no leak finding when any measured wall is at risk or incomplete', () => {
  const rows = readings(); rows[0].wallTemp = null;
  assert.equal(diagnose(rows).code, 'unknown');
  rows[0].wallTemp = 6;
  assert.equal(diagnose(rows).code, 'unknown');
});
test('missing data cannot shrink denominator and create a repeated pattern', () => {
  const rows = readings({ indoorRH: 90 }, 6);
  for (const row of rows.slice(2)) { row.outdoorTemp = null; row.outdoorRH = null; }
  assert.equal(diagnose(rows).code, 'unknown');
});
test('short temperature gap cannot label a wall cold', () => {
  const result = diagnose(readings({ outdoorTemp: 18, indoorRH: 80, wallTemp: 16 }));
  assert.equal(result.counts.coldWall, 0);
  assert.ok(result.unknown.some(s => s.includes('5°C')));
});
test('single isolated high reading is reported as evidence, not a recurrent finding', () => {
  const rows = readings(); rows[0].indoorRH = 90;
  const result = diagnose(rows); assert.equal(result.code, 'unknown');
  assert.equal(result.counts.highMoisture, 1);
  assert.ok(result.against.some(s => s.includes('3 matched')));
});
