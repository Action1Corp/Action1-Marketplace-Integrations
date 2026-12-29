const { weekdays } = require('./schedule.mjs');
const minute = 60_000;
const day = 86_400_000;

function wallClock(timezone) {
  const formatter = new Intl.DateTimeFormat('sv-SE', {
    timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
  });
  return time => {
    const parts = Object.fromEntries(formatter.formatToParts(time).map(part => [part.type, part.value]));
    return Date.parse(parts.year + '-' + parts.month + '-' + parts.day + 'T' + parts.hour + ':' + parts.minute + ':00Z');
  };
}

function zonedInstant(local, clock) {
  // One local clock time can have two UTC candidates at the fall DST change.
  // Use the first occurrence. If the time is skipped in spring, use the first
  // compatible time obtained by applying the offset from before the change.
  const candidates = [...new Set([-day, 0, day].map(delta => local - (clock(local + delta) - (local + delta))))];
  const exact = candidates.filter(candidate => clock(candidate) === local);
  if (exact.length) return Math.min(...exact);
  return Math.min(...candidates.filter(candidate => clock(candidate) > local));
}

function nextOccurrence(schedule, after) {
  if (schedule.frequency === 'none') return null;
  if (schedule.timezone === 'LOCALTIME') {
    throw new Error('Choose Current Timezone to enable a scheduled chain. Local Endpoint Time is not available for chain execution yet.');
  }
  const clock = wallClock(schedule.timezone);
  const anchor = schedule.date && Date.parse(schedule.date + 'T' + schedule.time + ':00Z');
  if (schedule.frequency === 'once' || schedule.frequency === 'hourly') {
    const first = zonedInstant(anchor, clock);
    if (first > after) return first;
    if (schedule.frequency === 'once') return null;
    const interval = schedule.intervalHours * 60 * minute;
    return first + (Math.floor((after - first) / interval) + 1) * interval;
  }
  const [hour, minutes] = schedule.time.split(':').map(Number);
  const localToday = Math.floor(clock(after) / day) * day;
  const start = anchor ? Math.max(localToday, Math.floor(anchor / day) * day) : localToday;
  for (let offset = 0; offset < 400; offset += 1) {
    const date = new Date(start + offset * day);
    const weekday = weekdays[date.getUTCDay()];
    const monthDay = date.getUTCDate();
    if (schedule.frequency === 'weekly' && !schedule.weekdays.includes(weekday)) continue;
    if (schedule.frequency === 'monthly' && schedule.dayOfMonth !== monthDay) continue;
    if (schedule.frequency === 'monthly-weekday' &&
      (schedule.weekday !== weekday || schedule.weekOfMonth !== Math.ceil(monthDay / 7))) continue;
    const instant = zonedInstant(date.getTime() + (hour * 60 + minutes) * minute, clock);
    if (instant > after) return instant;
  }
  return null;
}

module.exports = { nextOccurrence };
