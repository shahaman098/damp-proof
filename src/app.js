import { THRESHOLDS as T } from './thresholds.js';
import { parseCSV, validateReading, toCSV } from './csv.js';
import { displayTime } from './time.js';
import { fetchWeather, weatherMap, attachWeather } from './weather.js';
import { diagnose } from './diagnose.js';
import { counterfactual, minimumMoistureCut } from './physics.js';
import { drawChart } from './chart.js';

const $ = id => document.getElementById(id);
const fmt = (value, places = 1) => Number.isFinite(value) ? value.toFixed(places) : 'Not known';
const short = (value, places = 1) => Number.isFinite(value) ? value.toFixed(places) : 'n/a';
const state = { readings: [], result: null, demo: null, own: null, editing: null, revision: 0, letterEdited: false, scenario: [] };

function node(tag, text, className) {
  const element = document.createElement(tag);
  if (text !== undefined) element.textContent = text;
  if (className) element.className = className;
  return element;
}
function announce(message) { $('global-status').textContent = message; }
function errors(id, messages) {
  const target = $(id); target.replaceChildren();
  if (!messages.length) return;
  const list = node('ul');
  messages.forEach(message => list.append(node('li', message)));
  target.append(list);
}
function list(id, items) { $(id).replaceChildren(...items.map(item => node('li', item))); }
function labelTableCells(bodyId) {
  const body = $(bodyId);
  const headers = Array.from(body.closest('table').querySelectorAll('thead th'), th => th.textContent);
  for (const row of body.rows) Array.from(row.cells).forEach((cell, index) => { cell.dataset.label = headers[index]; });
}
function download(filename, text, type = 'text/plain') {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const anchor = node('a'); anchor.href = url; anchor.download = filename;
  document.body.append(anchor); anchor.click(); anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
function scrollToResult() {
  $('result-heading').focus({ preventScroll: true });
  $('results').scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' });
}
function resetForm() {
  $('reading-form').reset(); state.editing = null;
  $('save-reading').textContent = 'Add reading +'; $('cancel-edit').hidden = true;
  errors('reading-errors', []);
}
function resetScenario() { $('moisture-slider').value = '100'; $('warmer-wall').checked = false; }

function renderReadings() {
  $('reading-count').textContent = String(state.readings.length);
  $('empty-readings').hidden = state.readings.length > 0;
  $('reading-table-wrap').hidden = state.readings.length === 0;
  $('export-csv').disabled = state.readings.length === 0;
  $('demo-notice').hidden = !state.demo;
  $('demo-text').textContent = state.demo ? `${state.demo} example. Room and wall readings are invented, including any edits you make to this example. Outdoor values labelled “Bundled” are real Open-Meteo model data for SO22, 3–5 December 2026.` : '';
  $('start-own').textContent = state.own?.readings.length ? 'Return to my own readings' : 'Start my own readings';
  $('reading-rows').replaceChildren();
  state.readings.forEach((reading, index) => {
    const row = node('tr');
    const source = reading.weatherSource === 'manual' ? 'Entered by you' : reading.weatherSource === 'bundled' ? 'Bundled' : reading.weatherSource?.startsWith('Open-Meteo') ? reading.weatherSource : 'Missing';
    [displayTime(reading.datetime), short(reading.indoorTemp), `${short(reading.indoorRH, 0)}%`, short(reading.wallTemp), reading.outdoorTemp == null ? 'Not supplied' : `${short(reading.outdoorTemp)} / ${short(reading.outdoorRH, 0)}%`, source].forEach(value => row.append(node('td', value)));
    const actions = node('td');
    const edit = node('button', 'Edit', 'text-button'); edit.type = 'button'; edit.setAttribute('aria-label', `Edit reading ${index + 1}, ${displayTime(reading.datetime)}`);
    edit.addEventListener('click', () => editReading(index));
    const remove = node('button', 'Remove', 'text-button row-remove'); remove.type = 'button'; remove.setAttribute('aria-label', `Remove reading ${index + 1}`);
    remove.addEventListener('click', () => {
      state.readings.splice(index, 1); resetForm(); changed(); announce('Reading removed.');
    });
    actions.append(edit, remove); row.append(actions); $('reading-rows').append(row);
  });
  labelTableCells('reading-rows');
}

function changed() {
  state.revision++; state.readings.sort((a, b) => a.datetime.localeCompare(b.datetime));
  renderReadings();
  if (state.result) renderResult(false);
}

function editReading(index) {
  state.editing = index;
  const row = state.readings[index];
  const mapping = { datetime: 'datetime', indoorTemp: 'indoor-temp', indoorRH: 'indoor-rh', wallTemp: 'wall-temp', outdoorTemp: 'outdoor-temp', outdoorRH: 'outdoor-rh' };
  for (const [field, id] of Object.entries(mapping)) $(id).value = row[field] ?? '';
  document.querySelector('.entry-panel').open = true;
  if (row.outdoorTemp !== null) document.querySelector('.outdoor-entry').open = true;
  $('save-reading').textContent = 'Save reading'; $('cancel-edit').hidden = false;
  $('datetime').focus();
}

$('reading-form').addEventListener('submit', event => {
  event.preventDefault();
  try {
    const raw = Object.fromEntries(new FormData(event.currentTarget));
    const reading = validateReading(raw);
    if (state.readings.some((r, i) => i !== state.editing && r.datetime === reading.datetime)) throw new Error('A reading already exists at that time. Edit it or use a different time.');
    if (state.editing === null && state.readings.length >= T.maxReadings) throw new Error(`Use up to ${T.maxReadings} readings at a time.`);
    const previous = state.readings[state.editing];
    if (previous && previous.datetime === reading.datetime && previous.outdoorTemp === reading.outdoorTemp && previous.outdoorRH === reading.outdoorRH) {
      reading.weatherSource = previous.weatherSource; reading.weatherURL = previous.weatherURL; reading.weatherHour = previous.weatherHour;
    }
    let weatherCleared = false;
    if (previous && previous.datetime !== reading.datetime && previous.weatherSource !== 'manual' && previous.outdoorTemp === reading.outdoorTemp && previous.outdoorRH === reading.outdoorRH) {
      reading.outdoorTemp = null; reading.outdoorRH = null; reading.weatherSource = 'missing'; weatherCleared = true;
    }
    const editing = state.editing !== null;
    if (editing) state.readings[state.editing] = reading; else state.readings.push(reading);
    resetForm(); changed(); announce(weatherCleared ? 'Reading updated. The old matched weather was cleared because the time changed. Look up weather again or enter outdoor values for the new time.' : editing ? 'Reading updated. Any displayed result has been recalculated. Your edited letter, if any, has been kept; review it against the new finding.' : 'Reading added. Add another at a different time, or check your readings below.');
  } catch (error) { errors('reading-errors', [error.message]); }
});
$('cancel-edit').addEventListener('click', resetForm);

function importReadings(text) {
  const parsed = parseCSV(text); errors('csv-errors', parsed.errors);
  if (parsed.errors.length) return;
  state.readings = parsed.readings; state.demo = null; state.own = null;
  state.letterEdited = false; $('room-notes').value = ''; resetForm(); resetScenario(); changed();
  $('weather-status').textContent = 'CSV imported. Outdoor values in the file are labelled as entered by you. Look up any missing values below.';
  announce(`${parsed.readings.length} readings imported. Every row passed validation.`);
}
$('csv-form').addEventListener('submit', event => { event.preventDefault(); importReadings($('csv-text').value); });
$('csv-file').addEventListener('change', async event => {
  const file = event.target.files[0]; if (!file) return;
  if (file.size > T.maxCSVBytes) { errors('csv-errors', [`File is too large. Keep it below ${T.maxCSVBytes / 1000} kB.`]); event.target.value = ''; return; }
  try { const text = await file.text(); $('csv-text').value = text; importReadings(text); }
  catch { errors('csv-errors', ['Could not read that file. Try pasting the CSV instead.']); }
  event.target.value = '';
});
$('export-csv').addEventListener('click', () => download(state.demo ? 'damp-proof-invented-example.csv' : 'damp-proof-readings.csv', toCSV(state.readings), 'text/csv'));

$('weather-form').addEventListener('submit', async event => {
  event.preventDefault();
  if (!state.readings.length) { $('weather-status').textContent = 'Add at least one reading before finding weather.'; return; }
  const revision = state.revision, code = $('outcode').value;
  $('get-weather').disabled = true; $('get-weather').textContent = 'Finding weather…';
  $('weather-status').textContent = 'Matching your outward postcode and reading hours. Existing outdoor values will be kept.';
  try {
    const result = await fetchWeather(state.readings, code);
    if (revision !== state.revision || code !== $('outcode').value) { $('weather-status').textContent = 'The readings or postcode changed during the request. Find weather again to match them.'; return; }
    state.readings = result.readings; changed();
    $('weather-status').textContent = result.missing ? `${result.missing} reading(s) have no matching weather. No values were invented. Use Edit in the log to add outdoor temperature and RH for those times.` : 'Outdoor values are available for every reading. Open-Meteo supplies modelled weather for the containing UTC hour, not a sensor at your home. Existing entered values were kept.';
  } catch (error) {
    $('weather-status').textContent = `Weather could not be loaded. ${error.name === 'AbortError' ? 'The request timed out.' : error.message} Your readings are kept. Use Edit in the log and enter both outdoor values, or continue with a limited result.`;
  } finally { $('get-weather').disabled = false; $('get-weather').textContent = 'Find outdoor weather'; }
});

let exampleRequest = 0;
document.querySelectorAll('[data-example]').forEach(button => button.addEventListener('click', async () => {
  const request = ++exampleRequest, revision = state.revision;
  announce('Loading the offline example and its recorded weather…');
  try {
    const [examples, weather, provenance] = await Promise.all(['examples.json', 'weather-so22-2026-12-01.json', 'weather-so22-2026-12-01.provenance.json'].map(async name => {
      const response = await fetch(new URL(`../data/${name}`, import.meta.url));
      if (!response.ok) throw new Error('The bundled example files could not be loaded.');
      return response.json();
    }));
    if (request !== exampleRequest || revision !== state.revision) return;
    if (!state.demo) state.own = { readings: state.readings.map(r => ({ ...r })), outcode: $('outcode').value, letter: $('letter').value, letterEdited: state.letterEdited, notes: $('room-notes').value };
    const example = examples[button.dataset.example];
    const map = weatherMap(weather, 'bundled', provenance.query_url);
    state.readings = attachWeather(example.readings, map, { overwrite: true });
    if (state.readings.some(r => r.outdoorTemp === null)) throw new Error('The bundled weather is incomplete.');
    state.demo = example.label; state.letterEdited = false; $('room-notes').value = ''; $('outcode').value = 'SO22';
    resetScenario(); resetForm(); changed();
    $('weather-status').textContent = 'Example weather: real Open-Meteo hourly model data, SO22, 3–5 December 2026. Bundled locally; no external weather request was made.';
    announce(`${example.label} example loaded. The room and wall readings are invented; the outdoor weather is real model data.`);
    document.querySelector('.entry-panel').open = false;
    renderResult(true);
  } catch (error) { announce(`${error.message} Run this folder through an HTTP server so its local data files can load.`); }
}));

$('start-own').addEventListener('click', () => {
  const own = state.own;
  state.demo = null; state.own = null; state.readings = own?.readings ?? [];
  state.letterEdited = own?.letterEdited ?? false; $('letter').value = own?.letter ?? ''; $('room-notes').value = own?.notes ?? ''; $('outcode').value = own?.outcode ?? '';
  resetForm(); resetScenario(); changed();
  if (!state.readings.length) { state.result = null; $('results').hidden = true; $('evidence').hidden = true; }
  $('weather-status').textContent = 'Your own readings. Outdoor values can be entered with each reading or looked up below.';
  announce(state.readings.length ? 'Your previous readings have been restored.' : 'Ready for your own readings.');
  document.querySelector('.entry-panel').open = true;
  $('readings').scrollIntoView(); $('datetime').focus({ preventScroll: true });
});

const findingCopy = {
  moisture: 'Repeated readings have a high indoor moisture excess. The source could include ventilation, a leak or other moisture. These numbers do not identify who or what caused it.',
  wall: 'The measured wall is cold relative to the room and outside. Surface humidity reaches the comparison line even without a repeated high-moisture pattern.',
  both: 'The readings show both a high indoor moisture excess and a cold wall with surface humidity at the comparison line. Explore both changes below.',
  leak: 'If the wall is wet, these snapshots do not explain why. Ask for the wall, plumbing and weatherproofing to be checked. Unrecorded humid periods remain possible.',
  unknown: 'A few more matched readings may help. Check what is missing below. Report visible damp or mould even when this tool cannot explain it.'
};

function renderResult(scroll = false) {
  state.result = diagnose(state.readings);
  $('results').hidden = false; $('evidence').hidden = false;
  $('finding-label').textContent = state.result.code === 'unknown' ? 'There is not enough evidence' : 'The pattern points to';
  $('finding-title').textContent = state.result.finding;
  $('finding-description').textContent = findingCopy[state.result.code];
  list('supports', state.result.support); list('against', state.result.against); list('unknowns', state.result.unknown);
  const values = state.result.readings;
  const summary = state.result.summary;
  const factors = values.map(r => r.factor).filter(Number.isFinite);
  const metrics = [
    ['Readings at or above 80%', summary.count ? `${summary.atOrAbove} / ${summary.count}` : 'Unknown', summary.count ? `${fmt(summary.sharePercent, 0)}% of measured wall readings` : 'Add a wall temperature'],
    ['Average wall humidity', summary.count ? `${fmt(summary.meanRH)}%` : 'Unknown', 'Sample average, not a monthly mean'],
    ['Lowest wall factor', factors.length ? fmt(Math.min(...factors), 2) : 'Unknown', '0.75: dwelling design criterion']
  ];
  $('sampling-note').textContent = samplingSentence();
  const cut = minimumMoistureCut(state.readings);
  $('cut-number').textContent = cutLabel(cut);
  $('cut-note').textContent = `${cut.modelled} of ${state.readings.length} readings can be modelled.${cut.missing ? ` ${cut.missing} missing readings cannot be judged.` : ''} ${cut.status === 'possible' && cut.cutPercent > 0 ? 'Rounded up to the next whole percent that brings every one below 80%.' : cut.status === 'impossible' ? 'Even zero added moisture leaves at least one modelled reading at or above 80%.' : cut.status === 'possible' ? 'Every modelled reading is already below 80%.' : 'Add matched outdoor values and a wall temperature.'}`;
  const warmed = state.readings.map(r => counterfactual(r, { warmerWall: true }));
  const modelledWarm = warmed.filter(r => Number.isFinite(r.scenarioRH));
  const warmCount = modelledWarm.filter(r => r.scenarioRH >= T.surfaceRiskRH).length;
  $('warm-number').textContent = modelledWarm.length ? `${warmCount} / ${modelledWarm.length}` : 'Not known';
  const skipped = warmed.filter(r => r.factor === null).length;
  $('warm-note').textContent = `At or above 80%, with no moisture cut.${skipped ? ` The wall change cannot be applied to ${skipped} reading(s).` : ''} 0.75 is a design criterion for dwellings, not a guarantee at any humidity.`;
  const typical = values.length && values.every(r => r.moistureClass === 'typical');
  $('comparison-story').textContent = typical && cut.status === 'possible' && cut.cutPercent > 0
    ? `This room is already no damper than our typical-home comparison in every reading, yet you would still have to cut moisture excess by about ${wholeCut(cut)}%. ${warmCount === 0 && !skipped ? 'A warmer wall does it with no cut.' : 'See the warmer-wall result beside it.'} “Typical home” is our reading of older humidity classes, not a national average.`
    : 'Compare the moisture cut with a warmer wall, holding all other conditions fixed. These snapshots do not establish mould growth or predict a repair.';
  $('metrics').replaceChildren(...metrics.map(([label, value, note]) => { const metric = node('div', undefined, 'metric'); metric.append(node('p', label), node('strong', value), node('small', note)); return metric; }));
  $('warmer-wall').disabled = !values.some(r => r.factor !== null);
  if ($('warmer-wall').disabled) $('warmer-wall').checked = false;
  updateScenario(); renderSheet();
  if (scroll) scrollToResult();
}
$('analyse').addEventListener('click', () => renderResult(true));

// Round up, so the whole number shown is always enough.
function wholeCut(cut) { return Math.min(100, Math.floor(cut.boundaryPercent) + 1); }

function cutLabel(cut) {
  return cut.status === 'impossible' ? 'No cut is enough' : cut.status === 'unavailable' ? 'Not known' : cut.cutPercent === 0 ? '0%' : `About ${wholeCut(cut)}%`;
}
function samplingSentence() {
  const summary = state.result.summary;
  return `ISO 13788 section 5.3 uses 80% as a monthly mean surface RH criterion, not proof of mould from one hour. ${summary.shortPeriod ? `These wall readings cover ${summary.spanDays === null ? 'an unknown period' : fmt(summary.spanDays) + ' days'}, less than about a month (30 days).` : `These wall readings span ${fmt(summary.spanDays)} days, but sparse sampling may miss conditions between readings.`} The sample average is not a time-weighted monthly mean.${summary.missingTimes ? ' Some reading dates are missing.' : ''}`;
}
function measuredSentence() {
  const s = state.result.summary;
  return s.count ? `${s.atOrAbove} of ${s.count} wall readings (${fmt(s.sharePercent, 0)}%) are at or above 80% surface RH; sample average ${fmt(s.meanRH)}%.` : 'No wall surface RH can be calculated.';
}

function scenarioSentence(rows) {
  const known = rows.filter(r => Number.isFinite(r.scenarioRH));
  const risky = known.filter(r => r.scenarioRH >= T.surfaceRiskRH);
  if (!known.length) return 'Cannot calculate this without matched outdoor values and a wall temperature.';
  const missing = rows.length - known.length;
  return `${risky.length} of ${known.length} calculated readings ${risky.length === 1 ? 'is' : 'are'} still at or above 80% surface RH.${missing ? ` ${missing} reading(s) cannot be calculated.` : ''}`;
}

function updateScenario() {
  if (!state.result) return;
  const remaining = Number($('moisture-slider').value) / 100, warmerWall = $('warmer-wall').checked;
  $('moisture-value').textContent = `${Math.round(remaining * 100)}%`;
  $('moisture-slider').setAttribute('aria-valuetext', `${Math.round(remaining * 100)} percent of indoor moisture excess remaining`);
  const rows = state.readings.map(r => counterfactual(r, { remaining, warmerWall })); state.scenario = rows;
  const known = rows.filter(r => Number.isFinite(r.scenarioRH));
  const risk = known.filter(r => r.scenarioRH >= T.surfaceRiskRH);
  $('scenario-number').textContent = known.length ? `${risk.length} / ${known.length}` : 'Not known';
  $('scenario-summary').textContent = scenarioSentence(rows) + (known.length && risk.length === 0 ? ' This model falls below the comparison line at the recorded times. It does not show that the wall is dry or safe.' : '');
  const ineligible = rows.filter(r => r.factor === null).length;
  $('scenario-caveat').textContent = warmerWall && ineligible ? `The warmer-wall change cannot be applied to ${ineligible} reading(s): the wall temperature or a meaningful indoor/outdoor temperature gap is missing.` : 'The warmer-wall option never cools a wall that is already warmer. 0.75 is a dwelling design criterion, not a guarantee at any humidity or a model of a specific repair.';
  drawChart($('chart'), rows);
  $('chart-description').textContent = `${rows.length} recorded times. ${known.length} can be modelled. ${scenarioSentence(rows)} Lines connect snapshots; they do not establish conditions between readings.`;
  const typicalRows = state.readings.map(r => counterfactual(r, { typical: true, warmerWall }));
  const zeroRows = state.readings.map(r => counterfactual(r, { remaining: 0, warmerWall }));
  $('typical-result').replaceChildren(node('strong', 'At our typical-home comparison'), document.createTextNode(`Positive moisture excess capped at the older class 3 upper bound for each outdoor temperature: 8.10 hPa at 0°C or below, falling to zero at 20°C. Comparisons are omitted from 18°C. ${scenarioSentence(typicalRows)} “Typical home” is our interpretation, not a national average; the 2012 edition may place dwellings in class 2.${warmerWall ? ' Includes the warmer-wall option.' : ''}`));
  const zeroRisk = zeroRows.some(r => r.scenarioRH !== null && r.scenarioRH >= T.surfaceRiskRH);
  $('zero-result').replaceChildren(node('strong', 'At zero added moisture'), document.createTextNode(`${scenarioSentence(zeroRows)} ${zeroRisk ? 'Even removing all added moisture would not bring every wall reading below the comparison line in this model.' : known.length ? 'Lower moisture could bring these snapshots below the comparison line. This does not show that ventilation alone can achieve it in practice.' : ''}${warmerWall ? ' Includes the warmer-wall option.' : ''}`));
  $('chart-data-rows').replaceChildren(...rows.map(row => {
    const tr = node('tr'); [displayTime(row.datetime), `${short(row.surfaceRH)}${row.surfaceRH === null ? '' : '%'}`, `${short(row.scenarioRH)}${row.scenarioRH === null ? '' : '%'}`, short(row.dewPoint), short(row.moistureExcess), short(row.absoluteHumidityExcess), short(row.factor, 2), row.moistureClass === 'unavailable' ? 'Not meaningful / missing data' : `${row.moistureClass === 'typical' ? 'At or below typical' : row.moistureClass === 'high' ? 'High' : 'Between bounds'} (typical ≤${fmt(row.humidityLimits.typicalHPa, 2)}, high >${fmt(row.humidityLimits.highHPa, 2)} hPa)`].forEach(value => tr.append(node('td', value))); return tr;
  }));
  labelTableCells('chart-data-rows');
  updateSheetScenario();
}
$('moisture-slider').addEventListener('input', updateScenario);
$('warmer-wall').addEventListener('change', updateScenario);
$('reset-scenario').addEventListener('click', () => { resetScenario(); updateScenario(); });
window.addEventListener('resize', () => { if (state.scenario.length) drawChart($('chart'), state.scenario); });

function defaultLetter() {
  const s = state.result.summary;
  return `Dear landlord,\n\nPlease investigate damp or mould in my home. This screening check ${state.result.code === 'unknown' ? 'has insufficient evidence for a finding' : `points to: ${state.result.finding.toLowerCase()}`}. It is not a survey or a finding of responsibility.\n\n${measuredSentence()} ISO 13788 section 5.3 uses 80% as a monthly mean criterion. One hour above it does not establish mould growth. ${s.shortPeriod ? 'The readings cover less than about a month, or their dates are missing.' : 'The readings span about a month or more, but may be sparse.'} Their sample average is not a monthly mean.\n\nPlease inspect ventilation, insulation and possible water ingress, and explain the next steps. Awaab’s Law covers social housing in England from 27 October 2025. As at 26 December 2026 it does not yet cover private renters; consultation remains open. I am not assuming those deadlines apply to my tenancy.\n\nKind regards,\n[Your name]`;

}
function sourceLabel(row) { return row.weatherSource === 'bundled' ? 'Model*' : row.weatherSource === 'manual' ? 'Entered' : row.weatherSource?.startsWith('Open-Meteo') ? 'Model' : 'Missing'; }
function updatePrintText() {
  $('letter-print').textContent = $('letter').value;
  $('notes-print').textContent = $('room-notes').value ? `Room / wall notes: ${$('room-notes').value}` : '';
}
function updateSheetScenario() {
  $('sheet-scenario').textContent = `Moisture cut needed at the measured wall: ${cutLabel(minimumMoistureCut(state.readings))}. Warming the wall to 0.75, no cut: ${$('warm-number').textContent} at or above 80%. Separate what-if scenario: ${$('moisture-slider').value}% moisture excess remaining; warmer wall ${$('warmer-wall').checked ? 'on' : 'off'}. ${scenarioSentence(state.scenario)}`;
}
function renderSheet() {
  $('sheet-date').textContent = `Prepared ${new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium' }).format(new Date())}`;
  $('sheet-context').textContent = `${state.demo ? `ILLUSTRATIVE ${state.demo.toUpperCase()} EXAMPLE: room and wall readings are invented. ` : 'User-entered room and wall readings. '}${state.readings.length} reading(s). Outdoor source is recorded for each row. Local method version 1.1.`;
  $('sheet-finding').textContent = state.result.statement;
  $('sheet-measurements').textContent = measuredSentence();
  $('sheet-sampling').textContent = samplingSentence();
  if (!state.letterEdited) $('letter').value = defaultLetter();
  $('sheet-rows').replaceChildren(...state.result.readings.slice(0, T.printRows).map(row => {
    const tr = node('tr'); [row.datetime.slice(0, 16).replace('T', ' '), short(row.indoorTemp), short(row.indoorRH, 0), short(row.wallTemp), short(row.outdoorTemp), short(row.outdoorRH, 0), short(row.surfaceRH, 0), sourceLabel(row)].forEach(value => tr.append(node('td', value))); return tr;
  }));
  labelTableCells('sheet-rows');
  $('sheet-table-note').textContent = `${state.readings.length > T.printRows ? `First ${T.printRows} of ${state.readings.length} readings shown to keep this sheet to one page. The finding uses all readings. Download the full CSV or copy/save the full text as an attachment. ` : 'All readings shown. '}“n/a” means not supplied or not calculable. “Model*” is bundled outdoor weather for invented examples. “Entered” is user-supplied weather.`;
  const sources = [...new Set(state.readings.map(r => r.weatherSource).filter(Boolean))];
  $('sheet-weather-credit').textContent = `Outdoor data: ${sources.join(', ') || 'none'}. Model weather by Open-Meteo (open-meteo.com), CC BY 4.0, matched to the containing UTC hour. It is not measured at this wall. Full query URLs are included in copied/saved text. Method and sources: see the accompanying Method page.`;
  updateSheetScenario(); updatePrintText();
}
$('letter').addEventListener('input', () => { state.letterEdited = true; updatePrintText(); });
$('room-notes').addEventListener('input', updatePrintText);

function evidenceText() {
  const queries = [...new Set(state.readings.map(r => r.weatherURL).filter(Boolean))];
  const lines = state.result.readings.map(row => `${row.datetime} | ${short(row.indoorTemp)} | ${short(row.indoorRH)} | ${short(row.wallTemp)} | ${short(row.outdoorTemp)} | ${short(row.outdoorRH)} | ${short(row.surfaceRH)} | ${sourceLabel(row)}`);
  return ['DAMP PROOF / EVIDENCE SHEET', $('sheet-date').textContent, $('sheet-context').textContent, $('sheet-finding').textContent, $('sheet-measurements').textContent, $('sheet-sampling').textContent, '', $('letter').value, '', $('room-notes').value, '', 'What supports it:', ...state.result.support, 'What argues against it:', ...state.result.against, 'What is not known:', ...state.result.unknown, '', 'ALL READINGS: UTC | Room °C | Room RH % | Wall °C | Outdoor °C | Outdoor RH % | Surface RH % | Source', ...lines, '', $('sheet-scenario').textContent, '', ...Array.from(document.querySelectorAll('.sheet-footer p'), p => p.textContent), '', 'Weather query URLs:', ...queries, '', `Method: ${new URL('../method.html', import.meta.url).href}`].join('\n');
}
$('copy-sheet').addEventListener('click', async () => {
  const text = evidenceText();
  try { if (!navigator.clipboard?.writeText) throw new Error('Clipboard unavailable'); await navigator.clipboard.writeText(text); $('copy-status').textContent = 'Copied the evidence sheet, all readings and weather source URLs.'; $('copy-fallback').hidden = true; }
  catch { $('copy-fallback').hidden = false; $('copy-fallback').value = text; $('copy-fallback').focus(); $('copy-fallback').select(); $('copy-status').textContent = 'This browser blocked automatic copying. The full text is selected below; use your browser’s copy command, or Save as text.'; }
});
$('download-sheet').addEventListener('click', () => download(state.demo ? 'damp-proof-example-evidence.txt' : 'damp-proof-evidence.txt', evidenceText()));
$('print-sheet').addEventListener('click', () => { updatePrintText(); window.print(); });
renderReadings();
