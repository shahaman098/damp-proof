import test from 'node:test';
import assert from 'node:assert/strict';
import { parseCSV, validateReading, toCSV } from '../src/csv.js';
import { parseDateTime, hourKey } from '../src/time.js';

test('UK winter and summer dates resolve independently of host timezone', () => {
  for (const zone of ['UTC', 'America/New_York', 'Asia/Tokyo']) {
    const before = process.env.TZ; process.env.TZ = zone;
    try {
      assert.equal(parseDateTime('2026-12-03 08:00'), '2026-12-03T08:00:00.000Z');
      assert.equal(parseDateTime('03/07/2026 08:00'), '2026-07-03T07:00:00.000Z');
    } finally { if (before === undefined) delete process.env.TZ; else process.env.TZ = before; }
  }
});
test('spring missing time and autumn repeated time require explicit valid instants', () => {
  assert.throws(() => parseDateTime('2026-03-29 01:30'), /does not exist/);
  assert.throws(() => parseDateTime('2026-10-25 01:30'), /occurs twice/);
  assert.equal(parseDateTime('2026-10-25 01:30+01:00'), '2026-10-25T00:30:00.000Z');
  assert.equal(parseDateTime('2026-10-25 01:30+00:00'), '2026-10-25T01:30:00.000Z');
  assert.equal(hourKey(parseDateTime('2026-07-03 00:30')), '2026-07-02T23:00');
});
test('impossible dates, rollover and invalid offsets are rejected', () => {
  for (const text of ['2026-02-29 12:00', '2026-04-31 12:00', '2026-12-01 24:00', '2026-12-01 12:60', '2026-12-01 12:00+15:00', '2026-12-01 12:00+14:30', '12-01-26']) assert.throws(() => parseDateTime(text));
  assert.equal(parseDateTime('2024-02-29T12:00Z'), '2024-02-29T12:00:00.000Z');
});
test('CSV accepts BOM, CRLF, units, quoted values and blank optional data', () => {
  const result = parseCSV('\uFEFFdatetime,indoor_temp,indoor_rh,wall_temp\r\n"2026-12-03 08:00",20°C,60%,\r\n2026-12-03 20:00,19,62,12\r\n');
  assert.deepEqual(result.errors, []); assert.equal(result.readings.length, 2);
  assert.equal(result.readings[0].wallTemp, null);
  assert.equal(result.readings[0].outdoorRH, null);
});
test('CSV accepts semicolons and decimal commas with separate date/time columns', () => {
  const result = parseCSV('date;time;room temperature C;room humidity;wall temperature\n03/12/2026;08:00;20,5;60;12,1');
  assert.deepEqual(result.errors, []); assert.equal(result.readings[0].indoorTemp, 20.5);
});
test('CSV accepts tabs and headerless rows, and sorts by instant', () => {
  const result = parseCSV('2026-12-03 20:00\t20\t60\t12\n2026-12-03 08:00\t19\t59\t');
  assert.deepEqual(result.errors, []); assert.equal(result.readings[0].indoorRH, 59);
});
test('CSV reports row-specific numeric, missing, quote and column errors', () => {
  const bad = parseCSV('datetime,indoor_temp,indoor_rh\n2026-12-03 08:00,twenty,60\n2026-12-03 09:00,20,101\n2026-12-03 10:00,,50\n2026-12-03 11:00,20,50,12');
  assert.equal(bad.errors.length, 4);
  assert.match(bad.errors[0], /Row 2.*number/); assert.match(bad.errors[3], /Row 5.*columns/);
  assert.match(parseCSV('"2026-12-03 08:00,20,50').errors[0], /not closed/);
  assert.match(parseCSV('"2026-12-03 08:00"oops,20,50').errors[0], /closing quote/);
});
test('partial outdoor data, duplicate instants and unknown headings fail', () => {
  assert.match(parseCSV('2026-12-03 08:00,20,60,12,8,').errors[0], /both outdoor/);
  assert.match(parseCSV('2026-07-03 08:00,20,60\n2026-07-03T07:00Z,20,60').errors[0], /Duplicate/);
  assert.match(parseCSV('datetime,indoor_temp,humidity,mystery\n2026-12-03 08:00,20,50,12').errors[0], /unknown column/);
  assert.match(parseCSV('datetime,indoor_temp,indoor_temp\n2026-12-03 08:00,20,50').errors.join(' '), /duplicate/);
});
test('empty, header-only, overlarge and excessive row imports are rejected', () => {
  assert.ok(parseCSV('').errors.length);
  assert.ok(parseCSV('""').errors.length);
  assert.ok(parseCSV('\n\n" "\n').errors.length);
  assert.ok(parseCSV('datetime,indoor_temp,indoor_rh').errors.length);
  assert.match(parseCSV('x'.repeat(100001)).errors[0], /too large/);
  assert.match(parseCSV(Array(169).fill('2026-12-03 08:00,20,60').join('\n')).errors[0], /168/);
});
test('formula and HTML payloads cannot become numeric readings', () => {
  for (const value of ['=1+1', 'Infinity', '<img src=x onerror=alert(1)>', '20abc', '0x10']) {
    assert.throws(() => validateReading({ datetime: '2026-12-03 08:00', indoorTemp: value, indoorRH: '60' }));
  }
});
test('CSV export round-trips zeroes, missing wall and explicit UTC', () => {
  const first = parseCSV('2026-12-03 08:00,0,0,,0,100');
  assert.deepEqual(first.errors, []);
  const second = parseCSV(toCSV(first.readings));
  assert.deepEqual(second.errors, []); assert.deepEqual(second.readings, first.readings);
});
