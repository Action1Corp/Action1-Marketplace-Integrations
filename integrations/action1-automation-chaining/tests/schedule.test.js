const assert = require('node:assert/strict');
const { test } = require('node:test');
const { normalizeSchedule, scheduleForEditing } = require('../schedule.mjs');

const base = { timezone: 'America/New_York', time: '08:30', retryMinutes: 60 };

test('retains Action1-style monthly schedules and local endpoint time when reopening a draft', () => {
  const schedule = normalizeSchedule({ ...base, frequency: 'monthly-weekday', weekOfMonth: '2', weekday: 'Mon', timezone: 'LOCALTIME' });
  assert.deepEqual(schedule, { ...base, frequency: 'monthly-weekday', weekOfMonth: 2, weekday: 'Mon', timezone: 'LOCALTIME' });
  assert.deepEqual(normalizeSchedule(scheduleForEditing(schedule)), schedule);
  assert.deepEqual(normalizeSchedule({ ...base, frequency: 'none' }), { frequency: 'none' });
});

test('validates recurring selections and their maintenance window', () => {
  assert.throws(() => normalizeSchedule({ ...base, frequency: 'weekly', weekdays: [] }), /at least one day/);
  assert.throws(() => normalizeSchedule({ ...base, frequency: 'weekly', weekdays: ['Fri', 'Sat'], retryMinutes: 1441 }), /deadline cannot exceed/);
  assert.throws(() => normalizeSchedule({ ...base, frequency: 'hourly', intervalHours: 2, date: '2027-01-03', retryMinutes: 121 }), /deadline cannot exceed/);
  assert.deepEqual(normalizeSchedule({ ...base, frequency: 'weekly', weekdays: ['Fri', 'Mon', 'Mon'] }).weekdays, ['Mon', 'Fri']);
  assert.throws(() => normalizeSchedule({ ...base, frequency: 'once', date: '2027-02-29' }), /valid start date/);
});
