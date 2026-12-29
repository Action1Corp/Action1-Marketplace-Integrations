export const weekdays = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
export const ordinals = ['First', 'Second', 'Third', 'Fourth', 'Fifth'];
export const frequencies = {
  once: 'One-time action',
  hourly: 'Every N hours',
  daily: 'Daily',
  weekly: 'Weekly',
  monthly: 'Monthly',
  'monthly-weekday': 'Monthly',
  none: 'Not scheduled'
};
export const minuteFactors = { minutes: 1, hours: 60, days: 1440 };

function integer(value) {
  return /^\d+$/.test(String(value)) ? Number(value) : NaN;
}

export function maximumRetryMinutes(schedule) {
  switch (schedule.frequency) {
    case 'hourly': return integer(schedule.intervalHours) * 60;
    case 'daily': return 1440;
    case 'weekly': {
      const days = weekdays.map((day, index) => schedule.weekdays?.includes(day) ? index : -1).filter(index => index >= 0);
      return days.length ? Math.min(...days.map((day, index) => (days[index + 1] ?? days[0] + 7) - day)) * 1440 : Infinity;
    }
    case 'monthly':
    case 'monthly-weekday': return 28 * 1440;
    default: return Infinity;
  }
}

export function withRetryMinutes(schedule, minutes) {
  const unit = Number.isSafeInteger(minutes) && minutes > 0 && minutes % 1440 === 0 ? 'days'
    : Number.isSafeInteger(minutes) && minutes > 0 && minutes % 60 === 0 ? 'hours' : 'minutes';
  return { ...schedule, retryValue: minutes / minuteFactors[unit], retryUnit: unit };
}

export function scheduleForEditing(saved = {}, localTimezone = 'UTC') {
  const [date = '', time = '09:00'] = (saved.start || '').split('T');
  const day = date && weekdays[new Date(date + 'T00:00:00Z').getUTCDay()];
  return withRetryMinutes({
    frequency: 'once',
    time,
    date,
    intervalHours: 1,
    weekdays: day ? [day] : [],
    dayOfMonth: 1,
    weekOfMonth: 1,
    weekday: 'Mon',
    ...saved,
    timezone: saved.timezone || localTimezone
  }, saved.retryMinutes ?? 1440);
}

export function normalizeSchedule(schedule) {
  const { frequency, date, time, timezone } = schedule ?? {};
  if (!Object.hasOwn(frequencies, frequency)) throw new Error('Choose an automation schedule.');
  if (frequency === 'none') return { frequency };

  const result = { frequency, time, timezone };
  if (!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time || '')) throw new Error('Enter a valid time.');
  if (typeof timezone !== 'string' || !timezone || timezone.length > 100) throw new Error('Choose a time zone.');
  if (timezone !== 'LOCALTIME') {
    try {
      new Intl.DateTimeFormat('en', { timeZone: timezone });
    } catch {
      throw new Error('Choose a valid time zone.');
    }
  }
  if (['once', 'hourly', 'daily'].includes(frequency)) {
    const start = new Date(date + 'T00:00:00Z');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date || '') || !Number.isFinite(start.getTime()) ||
        start.toISOString().slice(0, 10) !== date) throw new Error('Enter a valid start date.');
    result.date = date;
  }
  if (frequency === 'hourly') {
    result.intervalHours = integer(schedule.intervalHours);
    if (result.intervalHours < 1 || !Number.isSafeInteger(result.intervalHours * 60)) {
      throw new Error('Enter the interval in whole hours (at least 1).');
    }
  }
  if (frequency === 'weekly') {
    result.weekdays = Array.isArray(schedule.weekdays) ? weekdays.filter(day => schedule.weekdays.includes(day)) : [];
    if (!result.weekdays.length) throw new Error('Choose at least one day of the week.');
  }
  if (frequency === 'monthly') {
    result.dayOfMonth = integer(schedule.dayOfMonth);
    if (!Number.isInteger(result.dayOfMonth) || result.dayOfMonth < 1 || result.dayOfMonth > 31) {
      throw new Error('Choose a day from 1 through 31.');
    }
  }
  if (frequency === 'monthly-weekday') {
    result.weekOfMonth = integer(schedule.weekOfMonth);
    result.weekday = schedule.weekday;
    if (!ordinals[result.weekOfMonth - 1] || !weekdays.includes(result.weekday)) {
      throw new Error('Choose a week and a weekday.');
    }
  }
  const retryMinutes = Object.hasOwn(minuteFactors, schedule.retryUnit)
    ? integer(schedule.retryValue) * minuteFactors[schedule.retryUnit]
    : integer(schedule.retryMinutes);
  if (!Number.isSafeInteger(retryMinutes) || retryMinutes < 1) {
    throw new Error('Enter an automation completion deadline greater than zero.');
  }
  if (retryMinutes > maximumRetryMinutes(result)) {
    throw new Error('The automation completion deadline cannot exceed the time between scheduled runs.');
  }
  return { ...result, retryMinutes };
}

export function describeSchedule(schedule) {
  if (schedule.frequency === 'none') return { summary: frequencies.none };
  const parts = [
    schedule.frequency === 'hourly' ? 'Every ' + schedule.intervalHours + ' hours' : frequencies[schedule.frequency]
  ];
  if (schedule.date && ['once', 'hourly', 'daily'].includes(schedule.frequency)) parts.push(schedule.date);
  if (schedule.frequency === 'weekly') parts.push(schedule.weekdays.join(', '));
  if (schedule.frequency === 'monthly') parts.push('Day ' + schedule.dayOfMonth);
  if (schedule.frequency === 'monthly-weekday') parts.push(ordinals[schedule.weekOfMonth - 1] + ' ' + schedule.weekday);
  parts.push(schedule.time, schedule.timezone === 'LOCALTIME' ? 'Local Endpoint Time' : schedule.timezone);
  const draft = withRetryMinutes({}, schedule.retryMinutes);
  return { summary: parts.join(' · '), deadline: draft.retryValue + ' ' + draft.retryUnit };
}
