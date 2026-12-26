import { analyseReading, surfaceSummary } from './physics.js';
import { THRESHOLDS as T } from './thresholds.js';

export const FINDINGS = Object.freeze({
  moisture: 'Too much moisture in the air',
  wall: 'The wall is too cold',
  both: 'Both',
  leak: 'Readings do not explain a wet wall, so check for a leak',
  unknown: 'Not enough to say'
});

export function diagnose(readings) {
  const rows = readings.map(analyseReading);
  const valid = rows.filter(r => r.indoorPressure !== null);
  const outdoor = valid.filter(r => r.moistureExcess !== null);
  const wall = valid.filter(r => r.surfaceRH !== null);
  const comparable = outdoor.filter(r => r.moistureClass !== 'unavailable');
  const high = comparable.filter(r => r.moistureClass === 'high');
  const cold = wall.filter(r => r.factor !== null && r.factor < T.wallFactor && r.atRisk);
  const required = Math.max(T.minimumFlaggedReadings, Math.ceil(valid.length * T.recurringFraction));
  const enough = valid.length >= T.minimumReadings;
  const hasMoisture = enough && high.length >= required;
  const hasCold = enough && cold.length >= required;
  let code = 'unknown';
  if (hasMoisture && hasCold) code = 'both';
  else if (hasMoisture) code = 'moisture';
  else if (hasCold) code = 'wall';
  else if (enough && wall.length === valid.length && outdoor.length === valid.length && wall.every(r => !r.atRisk)) code = 'leak';

  const support = [];
  if (high.length) support.push(`${high.length} of ${valid.length} readings have indoor moisture excess above the outdoor-temperature-dependent class 4 upper bound (our high-moisture comparison).`);
  if (cold.length) support.push(`${cold.length} of ${valid.length} readings combine surface RH at or above ${T.surfaceRiskRH}% with a temperature factor below ${T.wallFactor}.`);
  if (code === 'leak') support.push(`All ${wall.length} measured wall readings are below ${T.surfaceRiskRH}% surface RH. These snapshots do not explain a wet wall.`);
  if (!support.length) support.push('These readings do not establish a repeated moisture or cold-wall pattern under this screening method.');

  const against = [];
  if (code !== 'wall' && code !== 'leak' && comparable.length - high.length > 0) against.push(`${comparable.length - high.length} matched readings do not exceed the high-moisture threshold.`);
  const notCold = wall.filter(r => r.factor !== null && r.factor >= T.wallFactor);
  if (code !== 'moisture' && code !== 'leak' && notCold.length) against.push(`${notCold.length} wall readings meet or exceed the ${T.wallFactor} comparison factor.`);
  const below = wall.filter(r => !r.atRisk);
  if (code !== 'leak' && below.length) against.push(`${below.length} wall readings are below the ${T.surfaceRiskRH}% comparison line.`);
  if (code === 'leak') against.push('Unrecorded cold or humid periods could still explain condensation. This does not identify a leak.');
  if (!against.length) against.push('No contrary pattern appears in these snapshots. That does not rule out other causes.');

  const summary = surfaceSummary(readings);
  const unknown = ['ISO 13788 section 5.3 uses 80% surface RH as a monthly mean criterion. A single hour at or above 80% does not establish mould growth. The sample average is not a time-weighted monthly mean.', 'Spot readings do not show how long conditions lasted. Sensor error, rain, plumbing, insulation and air movement have not been assessed.'];
  if (summary.shortPeriod) unknown.push('Wall readings cover less than about a month (30 days), or their dates are missing. They cannot establish a monthly mean.');
  if (comparable.length < outdoor.length) unknown.push('The humidity-class comparison is not meaningful near 20°C outdoors. We omit it from 18°C, our conservative guard; the moisture slider still uses the measured vapour pressures.');
  if (wall.length < valid.length) unknown.push(`Wall temperature is missing for ${valid.length - wall.length} readings. We cannot judge the wall at those times.`);
  if (!wall.length) unknown.push('Without a wall temperature, we cannot judge the wall.');
  if (outdoor.length < valid.length) unknown.push('Outdoor readings are missing. Moisture excess and wall performance cannot be assessed at those times.');
  if (wall.some(r => r.factor === null)) unknown.push(`A temperature factor needs indoors to be at least ${T.minTemperatureDifference}°C warmer than outdoors. Some readings cannot support that comparison.`);
  if (!enough) unknown.push(`Add at least ${T.minimumReadings} readings at different times for a screening finding.`);
  if (rows.some(r => r.factor !== null && (r.factor < 0 || r.factor > 1))) unknown.push('A wall temperature lies outside the indoor-to-outdoor range. Check the sensor, sun, heating and timing.');
  return { code, finding: FINDINGS[code], statement: code === 'unknown' ? 'There is not enough consistent evidence to say what this points to.' : `This pattern points to: ${FINDINGS[code].toLowerCase()}.`, support, against, unknown, summary, readings: rows, counts: { total: valid.length, highMoisture: high.length, coldWall: cold.length, atRisk: wall.filter(r => r.atRisk).length, measuredWall: wall.length } };
}
