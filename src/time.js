const london = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Europe/London', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
});

function localStamp(ms) {
  const parts = Object.fromEntries(london.formatToParts(new Date(ms)).map(p => [p.type, p.value]));
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}`;
}

export function parseDateTime(input) {
  let text = String(input ?? '').trim();
  text = text.replace(/^(\d{1,2})\/(\d{1,2})\/(\d{4})[ T]/, (_, d, m, y) => `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}T`).replace(' ', 'T');
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?(Z|[+-]\d{2}:\d{2})?$/i.exec(text);
  if (!match) throw new Error('Use YYYY-MM-DD HH:mm or DD/MM/YYYY HH:mm. Add Z or +01:00 to resolve a clock change.');
  const [, year, month, day, hour, minute, seconds = '00', fraction = '0', offset] = match;
  const naive = Date.UTC(+year, +month - 1, +day, +hour, +minute, +seconds, +fraction.padEnd(3, '0'));
  const date = new Date(naive);
  if (+year < 1940 || date.getUTCFullYear() !== +year || date.getUTCMonth() !== +month - 1 || date.getUTCDate() !== +day || +hour > 23 || +minute > 59 || +seconds > 59) throw new Error('This date or time is not valid.');
  if (offset) {
    if (offset.toUpperCase() !== 'Z' && (+offset.slice(1, 3) > 14 || +offset.slice(4) > 59 || (+offset.slice(1, 3) === 14 && +offset.slice(4) !== 0))) throw new Error('This UTC offset is not valid.');
    return new Date(text).toISOString();
  }
  const target = `${year}-${month}-${day}T${hour}:${minute}`;
  const candidates = [naive, naive - 3600000].filter(ms => localStamp(ms) === target);
  if (!candidates.length) throw new Error('This UK time does not exist when the clocks go forward. Use a valid time with its UTC offset.');
  if (candidates.length > 1) throw new Error('This UK time occurs twice when the clocks go back. Add +01:00 for BST or +00:00 for GMT.');
  return new Date(candidates[0]).toISOString();
}

export const hourKey = iso => new Date(Math.floor(Date.parse(iso) / 3600000) * 3600000).toISOString().slice(0, 16);
export function displayTime(iso) {
  return new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', timeZoneName: 'short' }).format(new Date(iso));
}
