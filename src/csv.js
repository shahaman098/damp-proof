import { THRESHOLDS as T } from './thresholds.js';
import { parseDateTime } from './time.js';

const aliases = {
  datetime: 'datetime', timestamp: 'datetime', dateandtime: 'datetime', date: 'date', time: 'time',
  indoortemp: 'indoorTemp', indoortempc: 'indoorTemp', roomtemp: 'indoorTemp', roomtemperature: 'indoorTemp', roomtemperaturec: 'indoorTemp', temperature: 'indoorTemp', temperaturec: 'indoorTemp', ti: 'indoorTemp',
  indoorrh: 'indoorRH', roomrh: 'indoorRH', roomhumidity: 'indoorRH', relativehumidity: 'indoorRH', humidity: 'indoorRH', rh: 'indoorRH',
  walltemp: 'wallTemp', walltempc: 'wallTemp', walltemperature: 'wallTemp', walltemperaturec: 'wallTemp', surfacetemperature: 'wallTemp', tsi: 'wallTemp',
  outdoortemp: 'outdoorTemp', outdoortempc: 'outdoorTemp', outdoortemperature: 'outdoorTemp', outdoortemperaturec: 'outdoorTemp', te: 'outdoorTemp',
  outdoorrh: 'outdoorRH', outdoorhumidity: 'outdoorRH'
};
const normalise = value => value.toLowerCase().replace(/[^a-z]/g, '');

function tokenise(text, delimiter) {
  const rows = [];
  let fields = [], value = '', quoted = false, closed = false, line = 1, startLine = 1;
  const commit = () => { fields.push(value.trim()); value = ''; closed = false; };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { value += '"'; i++; }
      else if (c === '"') { quoted = false; closed = true; }
      else { value += c; if (c === '\n') line++; }
    } else if (c === '"') {
      if (value.trim() || closed) throw new Error(`Row ${line}: unexpected quote.`);
      value = ''; quoted = true;
    } else if (c === delimiter) commit();
    else if (c === '\n') {
      commit();
      if (fields.some(Boolean)) rows.push({ fields, line: startLine });
      fields = []; line++; startLine = line;
    } else if (closed && c.trim()) throw new Error(`Row ${line}: text after a closing quote.`);
    else value += c;
  }
  if (quoted) throw new Error(`Row ${startLine}: a quoted value is not closed.`);
  commit();
  if (fields.some(Boolean)) rows.push({ fields, line: startLine });
  return rows;
}

export function parseNumber(value, name, optional = false, humidity = false) {
  const raw = String(value ?? '').trim();
  if (!raw && optional) return null;
  if (!raw) throw new Error(`${name} is missing.`);
  const clean = raw.replace(/\s*(?:°?\s*C|%)$/i, '').trim().replace(',', '.');
  if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(clean)) throw new Error(`${name} must be a number.`);
  const number = Number(clean);
  const min = humidity ? T.minRH : T.minTemperature, max = humidity ? T.maxRH : T.maxTemperature;
  if (!Number.isFinite(number) || number < min || number > max) throw new Error(`${name} must be from ${min} to ${max}${humidity ? '%' : '°C'}.`);
  return number;
}

export function validateReading(raw) {
  const datetime = parseDateTime(raw.datetime);
  const indoorTemp = parseNumber(raw.indoorTemp, 'Room temperature');
  const indoorRH = parseNumber(raw.indoorRH, 'Room RH', false, true);
  const wallTemp = parseNumber(raw.wallTemp, 'Wall temperature', true);
  const outdoorTemp = parseNumber(raw.outdoorTemp, 'Outdoor temperature', true);
  const outdoorRH = parseNumber(raw.outdoorRH, 'Outdoor RH', true, true);
  if ((outdoorTemp === null) !== (outdoorRH === null)) throw new Error('Provide both outdoor temperature and RH, or leave both blank.');
  return { datetime, indoorTemp, indoorRH, wallTemp, outdoorTemp, outdoorRH, weatherSource: outdoorTemp === null ? 'missing' : 'manual' };
}

export function parseCSV(input) {
  const errors = [], readings = [];
  if (new TextEncoder().encode(input).length > T.maxCSVBytes) return { readings, errors: [`CSV is too large. Keep it below ${T.maxCSVBytes / 1000} kB.`] };
  const text = input.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  if (!text.trim()) return { readings, errors: ['Paste or choose a CSV file first.'] };
  const first = text.split('\n').find(line => line.trim());
  const delimiter = first.includes('\t') ? '\t' : first.includes(';') ? ';' : ',';
  let rows;
  try { rows = tokenise(text, delimiter); }
  catch (error) { return { readings, errors: [error.message] }; }
  if (!rows.length) return { readings, errors: ['There are no readings in this CSV.'] };
  let columns = rows[0].fields.map(f => aliases[normalise(f)]);
  const hasHeader = columns.some(Boolean);
  if (hasHeader) {
    const unknown = rows[0].fields.filter((_, i) => !columns[i]);
    if (unknown.length) errors.push(`Header: unknown column(s): ${unknown.join(', ')}. Use the template headings.`);
    if (new Set(columns).size !== columns.length) errors.push('Header: duplicate columns.');
    if (!columns.includes('indoorTemp') || !columns.includes('indoorRH') || !(columns.includes('datetime') || (columns.includes('date') && columns.includes('time')))) errors.push('Header: include datetime, indoor_temp and indoor_rh. Separate date and time columns also work.');
    rows = rows.slice(1);
  } else columns = ['datetime', 'indoorTemp', 'indoorRH', 'wallTemp', 'outdoorTemp', 'outdoorRH'].slice(0, rows[0].fields.length);
  if (errors.length) return { readings, errors };
  if (!rows.length) errors.push('There are headings but no readings.');
  if (rows.length > T.maxReadings) return { readings, errors: [`Use up to ${T.maxReadings} readings at a time.`] };
  const seen = new Set();
  for (const row of rows) {
    try {
      if (row.fields.length !== columns.length || columns.length < 3 || columns.length > 7) throw new Error(`Expected ${columns.length} columns; found ${row.fields.length}.`);
      const raw = Object.fromEntries(columns.map((key, i) => [key, row.fields[i]]));
      if (!raw.datetime) raw.datetime = `${raw.date} ${raw.time}`;
      const reading = validateReading(raw);
      if (seen.has(reading.datetime)) throw new Error('Duplicate time. Keep one reading for each instant.');
      seen.add(reading.datetime);
      readings.push(reading);
    } catch (error) { errors.push(`Row ${row.line}: ${error.message}`); }
  }
  readings.sort((a, b) => a.datetime.localeCompare(b.datetime));
  // The UI imports nothing when errors exist; it never silently drops bad rows.
  return { readings, errors };
}

export function toCSV(readings) {
  return ['datetime,indoor_temp,indoor_rh,wall_temp,outdoor_temp,outdoor_rh', ...readings.map(r => [r.datetime, r.indoorTemp, r.indoorRH, r.wallTemp ?? '', r.outdoorTemp ?? '', r.outdoorRH ?? ''].join(','))].join('\n');
}
