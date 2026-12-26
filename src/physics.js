import { THRESHOLDS as T, humidityClassLimits } from './thresholds.js';

const validTemperature = value => Number.isFinite(value) && value >= T.minTemperature && value <= T.maxTemperature;
const validRH = value => Number.isFinite(value) && value >= T.minRH && value <= T.maxRH;

// Magnus over liquid water, hPa. Sensirion / WMO coefficients.
export function saturationVapourPressure(temperature) {
  if (!validTemperature(temperature)) return null;
  return 6.112 * Math.exp(17.62 * temperature / (243.12 + temperature));
}

export function vapourPressure(temperature, rh) {
  const saturation = saturationVapourPressure(temperature);
  return saturation === null || !validRH(rh) ? null : saturation * rh / 100;
}

export function dewPoint(temperature, rh) {
  if (!validTemperature(temperature) || !validRH(rh) || rh === 0) return null;
  const gamma = Math.log(rh / 100) + 17.62 * temperature / (243.12 + temperature);
  return 243.12 * gamma / (17.62 - gamma);
}

// Ideal-gas water vapour density, g/m³. Vaisala HMP155, C = 216.679.
export function absoluteHumidity(temperature, rh) {
  const pressure = vapourPressure(temperature, rh);
  return pressure === null ? null : 216.679 * pressure / (temperature + 273.15);
}

export function temperatureFactor(indoor, outdoor, wall) {
  if (![indoor, outdoor, wall].every(validTemperature) || indoor - outdoor < T.minTemperatureDifference) return null;
  return (wall - outdoor) / (indoor - outdoor);
}

export function surfaceRelativeHumidity(indoor, rh, wall) {
  const pressure = vapourPressure(indoor, rh);
  const saturation = saturationVapourPressure(wall);
  return pressure === null || saturation === null ? null : pressure / saturation * 100;
}

function pressureAfterCut(indoor, outdoor, remaining) {
  if (indoor <= outdoor || remaining === 1) return indoor;
  // Interpolate from outdoors to avoid subtractive cancellation at zero excess.
  return outdoor + (indoor - outdoor) * remaining;
}

export function analyseReading(reading) {
  const indoorPressure = vapourPressure(reading.indoorTemp, reading.indoorRH);
  const outdoorPressure = vapourPressure(reading.outdoorTemp, reading.outdoorRH);
  const indoorAH = absoluteHumidity(reading.indoorTemp, reading.indoorRH);
  const outdoorAH = absoluteHumidity(reading.outdoorTemp, reading.outdoorRH);
  const surfaceRH = surfaceRelativeHumidity(reading.indoorTemp, reading.indoorRH, reading.wallTemp);
  const humidityLimits = humidityClassLimits(reading.outdoorTemp);
  const moistureExcess = indoorPressure === null || outdoorPressure === null ? null : indoorPressure - outdoorPressure;
  return {
    ...reading, indoorPressure, outdoorPressure, indoorAH, outdoorAH,
    dewPoint: dewPoint(reading.indoorTemp, reading.indoorRH),
    moistureExcess, humidityLimits,
    moistureClass: moistureExcess === null || !humidityLimits?.meaningful ? 'unavailable' : moistureExcess <= humidityLimits.typicalHPa ? 'typical' : moistureExcess > humidityLimits.highHPa ? 'high' : 'between',
    absoluteHumidityExcess: indoorAH === null || outdoorAH === null ? null : indoorAH - outdoorAH,
    factor: temperatureFactor(reading.indoorTemp, reading.outdoorTemp, reading.wallTemp),
    surfaceRH, atRisk: surfaceRH === null ? null : surfaceRH >= T.surfaceRiskRH
  };
}

// Hold temperatures fixed. Scale only positive indoor vapour-pressure excess.
// At zero excess, indoor/outdoor vapour pressures match, not their RH or density.
export function counterfactual(reading, { remaining = 1, warmerWall = false, typical = false } = {}) {
  const base = analyseReading(reading);
  if (base.moistureExcess === null || base.surfaceRH === null) return { ...base, scenarioRH: null, scenarioWallTemp: null };
  if (!Number.isFinite(remaining) || remaining < 0 || remaining > 1) throw new RangeError('Remaining moisture must be between 0 and 1.');
  if (typical && !base.humidityLimits?.meaningful) return { ...base, scenarioRH: null, scenarioWallTemp: null };
  const added = Math.max(0, base.moistureExcess);
  const reduction = typical ? Math.max(0, added - base.humidityLimits.typicalHPa) : added * (1 - remaining);
  const pressure = typical ? base.indoorPressure - reduction : pressureAfterCut(base.indoorPressure, base.outdoorPressure, remaining);
  const canWarm = warmerWall && base.factor !== null;
  const wall = canWarm ? Math.max(base.wallTemp, base.outdoorTemp + T.wallFactor * (base.indoorTemp - base.outdoorTemp)) : base.wallTemp;
  return { ...base, scenarioWallTemp: wall, scenarioRH: pressure / saturationVapourPressure(wall) * 100 };
}

// Solve e_inside - added * cut < 0.8 * es(wall) for every modelled reading.
// The maximum crossing is an exact algebraic boundary, not a stepped slider search.
// A strict inequality has an infimum, not an attained real-number minimum.
// Return the smallest representable JS percentage that actually passes the same
// floating-point calculation as the slider, as well as that algebraic boundary.
export function minimumMoistureCut(readings) {
  const rows = readings.map(analyseReading).filter(r => r.surfaceRH !== null && r.moistureExcess !== null);
  const coverage = { modelled: rows.length, missing: readings.length - rows.length };
  if (!rows.length) return { ...coverage, status: 'unavailable', cutPercent: null, boundaryPercent: null };
  const values = rows.map(r => ({ pressure: r.indoorPressure, outdoor: r.outdoorPressure, added: Math.max(0, r.moistureExcess), saturation: saturationVapourPressure(r.wallTemp) }));
  const passes = cut => values.every(r => {
    const remaining = 1 - cut / 100;
    return pressureAfterCut(r.pressure, r.outdoor, remaining) / r.saturation * 100 < T.surfaceRiskRH;
  });
  if (passes(0)) return { ...coverage, status: 'possible', cutPercent: 0, boundaryPercent: 0 };
  if (!passes(100)) return { ...coverage, status: 'impossible', cutPercent: null, boundaryPercent: null };
  const boundaryPercent = Math.max(0, ...values.filter(r => r.added > 0).map(r => 100 * (r.pressure - T.surfaceRiskRH / 100 * r.saturation) / r.added));
  // Positive IEEE-754 doubles have the same ordering as their unsigned bit words.
  // Resolve strict equality and rounding without a magic epsilon or coarse grid.
  const view = new DataView(new ArrayBuffer(8));
  const bits = n => { view.setFloat64(0, n); return view.getBigUint64(0); };
  const number = n => { view.setBigUint64(0, n); return view.getFloat64(0); };
  let low = 0n, high = bits(100);
  const seed = bits(Math.max(0, Math.min(100, boundaryPercent)));
  if (passes(number(seed))) high = seed; else low = seed;
  while (high - low > 1n) {
    const middle = (low + high) / 2n;
    if (passes(number(middle))) high = middle; else low = middle;
  }
  return { ...coverage, status: 'possible', cutPercent: number(high), boundaryPercent };
}

export function surfaceSummary(readings) {
  const rows = readings.map(analyseReading).filter(r => r.surfaceRH !== null);
  const times = rows.map(r => Date.parse(r.datetime)).filter(Number.isFinite);
  const spanDays = times.length ? (Math.max(...times) - Math.min(...times)) / 86400000 : null;
  const atOrAbove = rows.filter(r => r.surfaceRH >= T.surfaceRiskRH).length;
  return {
    count: rows.length, atOrAbove,
    sharePercent: rows.length ? 100 * atOrAbove / rows.length : null,
    meanRH: rows.length ? rows.reduce((sum, r) => sum + r.surfaceRH, 0) / rows.length : null,
    spanDays, shortPeriod: spanDays === null || spanDays < T.approximateMonthDays,
    missingTimes: rows.length - times.length
  };
}
