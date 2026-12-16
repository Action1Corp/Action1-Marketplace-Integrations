'use strict';

const MONTHS = Object.freeze(['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']);

// Action1 timestamps without an offset are displayed as their source wall time.
// No machine-local or implicit UTC conversion is applied.
function formatTicketTimestamp(value) {
  const raw = String(value ?? '').trim();
  if (!raw) return '-';
  const match = raw.match(/^(\d{4})-(\d{2})-(\d{2})(?:[T _](\d{2})[:-](\d{2})(?:[:-](\d{2})(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/i);
  if (!match) return raw;
  const [, year, month, day, hour, minute] = match;
  const monthNumber = Number(month);
  const dayNumber = Number(day);
  const yearNumber = Number(year);
  const leapYear = yearNumber % 4 === 0 && (yearNumber % 100 !== 0 || yearNumber % 400 === 0);
  const daysInMonth = [31, leapYear ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][monthNumber - 1];
  if (monthNumber < 1 || monthNumber > 12 || dayNumber < 1 || dayNumber > daysInMonth
    || (hour !== undefined && Number(hour) > 23) || (minute !== undefined && Number(minute) > 59)) return raw;
  const date = `${MONTHS[monthNumber - 1]} ${dayNumber}, ${year}`;
  return hour && minute ? `${date}, ${hour}:${minute}` : date;
}

function formatTicketDate(value) {
  const raw = String(value ?? '').trim();
  if (!raw) return '-';
  const match = raw.match(/^(\d{4})-(\d{2})-(\d{2})(?:[T _](\d{2})[:-](\d{2})(?:[:-](\d{2})(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/i);
  if (!match) return raw;
  const [, year, month, day, hour, minute] = match;
  const monthNumber = Number(month);
  const dayNumber = Number(day);
  const yearNumber = Number(year);
  const leapYear = yearNumber % 4 === 0 && (yearNumber % 100 !== 0 || yearNumber % 400 === 0);
  const daysInMonth = [31, leapYear ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][monthNumber - 1];
  if (monthNumber < 1 || monthNumber > 12 || dayNumber < 1 || dayNumber > daysInMonth
    || (hour !== undefined && Number(hour) > 23) || (minute !== undefined && Number(minute) > 59)) return raw;
  return `${MONTHS[monthNumber - 1]} ${dayNumber}, ${year}`;
}

module.exports = { formatTicketTimestamp, formatTicketDate };
