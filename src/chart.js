import { THRESHOLDS as T } from './thresholds.js';
import { displayTime } from './time.js';

const NS = 'http://www.w3.org/2000/svg';
function svgNode(name, attrs = {}, text = '') {
  const node = document.createElementNS(NS, name);
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
  if (text) node.textContent = text;
  return node;
}

export function drawChart(container, rows) {
  container.replaceChildren();
  const compact = window.matchMedia('(max-width: 650px)').matches;
  const width = compact ? 440 : 900, height = compact ? 285 : 310;
  const left = 44, right = 18, top = 33, bottom = 53;
  const values = rows.flatMap(r => [r.surfaceRH, r.scenarioRH]).filter(Number.isFinite);
  if (!values.length) {
    const note = document.createElement('p'); note.className = 'empty-state';
    note.textContent = 'Add a wall temperature to see the surface humidity chart.';
    container.append(note); return;
  }
  // Keep the 80% line visible; no clipping or capping of supersaturation values.
  const maxY = Math.max(100, Math.ceil(Math.max(...values) / 20) * 20);
  const times = rows.map(r => Date.parse(r.datetime));
  const first = Math.min(...times), last = Math.max(...times);
  const x = t => first === last ? (width + left - right) / 2 : left + (t - first) / (last - first) * (width - left - right);
  const y = value => height - bottom - value / maxY * (height - top - bottom);
  const svg = svgNode('svg', { viewBox: `0 0 ${width} ${height}`, role: 'img', 'aria-labelledby': 'chart-title chart-desc' });
  svg.append(svgNode('title', { id: 'chart-title' }, 'Wall surface relative humidity over time'));
  svg.append(svgNode('desc', { id: 'chart-desc' }, 'Dashed line: as measured. Solid line: chosen scenario. The comparison line is at 80%. ISO 13788 uses a monthly mean criterion; these are snapshots. Missing values leave gaps. Exact values are in the table below.'));
  svg.append(svgNode('rect', { x: left, y: top, width: width - left - right, height: y(T.surfaceRiskRH) - top, class: 'risk-area' }));
  const tickStep = Math.max(20, Math.ceil(maxY / 5 / 20) * 20);
  for (let value = 0; value <= maxY; value += tickStep) {
    svg.append(svgNode('line', { x1: left, y1: y(value), x2: width - right, y2: y(value), class: 'grid-line' }));
    svg.append(svgNode('text', { x: left - 9, y: y(value) + 4, 'text-anchor': 'end', class: 'axis-text' }, String(value)));
  }
  svg.append(svgNode('text', { x: left - 9, y: 17, 'text-anchor': 'end', class: 'axis-text' }, '% RH'));
  svg.append(svgNode('line', { x1: left, y1: y(T.surfaceRiskRH), x2: width - right, y2: y(T.surfaceRiskRH), class: 'risk-line' }));
  svg.append(svgNode('text', { x: width - right - 4, y: y(T.surfaceRiskRH) - 8, 'text-anchor': 'end', class: 'risk-text' }, '80% comparison'));
  for (const [key, lineClass, dotClass] of [['surfaceRH', 'measured-line', 'measured-dot'], ['scenarioRH', 'scenario-line', 'scenario-dot']]) {
    let path = '', connected = false;
    for (const row of rows) {
      if (!Number.isFinite(row[key])) { connected = false; continue; }
      const xx = x(Date.parse(row.datetime)), yy = y(row[key]);
      path += `${connected ? 'L' : 'M'}${xx.toFixed(2)},${yy.toFixed(2)} `;
      connected = true;
    }
    svg.append(svgNode('path', { d: path, class: lineClass }));
    for (const row of rows) if (Number.isFinite(row[key])) {
      const circle = svgNode('circle', { cx: x(Date.parse(row.datetime)), cy: y(row[key]), r: rows.length > 40 ? 2 : 4, class: dotClass });
      circle.append(svgNode('title', {}, `${displayTime(row.datetime)}: ${row[key].toFixed(1)}% ${key === 'surfaceRH' ? 'as measured' : 'in scenario'}`));
      svg.append(circle);
    }
  }
  const ticks = [...new Set([0, ...(compact ? [] : [Math.floor((rows.length - 1) / 2)]), rows.length - 1])];
  ticks.forEach((i, index) => {
    const text = svgNode('text', { x: x(times[i]), y: height - bottom + 22, 'text-anchor': ticks.length === 1 ? 'middle' : index === 0 ? 'start' : index === ticks.length - 1 ? 'end' : 'middle', class: 'axis-text' });
    const date = new Date(times[i]);
    const labelDate = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', day: 'numeric', month: 'short' }).format(date);
    const labelTime = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', hour: '2-digit', minute: '2-digit', timeZoneName: 'short' }).format(date);
    text.append(svgNode('tspan', { x: x(times[i]) }, labelDate), svgNode('tspan', { x: x(times[i]), dy: 17 }, labelTime));
    svg.append(text);
  });
  container.append(svg);
}
