const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const policy = require('../pollingPolicy.json');
const { validateSettings, validSchedule } = require('../polling');

test('polling options default to fifteen minutes and never fire less than five minutes apart', () => {
  assert.equal(policy.defaultSchedule, '*/15 * * * *');
  for (const option of policy.options) {
    assert.doesNotThrow(() => validateSettings({ CronSchedule_splunk: option.cron }));
    const [minute, hour] = option.cron.split(' ');
    const hits = [];
    for (let time = 0; time < 2880; time++) {
      const match = (expression, value) => expression === '*' || (expression.startsWith('*/') ? value % Number(expression.slice(2)) === 0 : value === Number(expression));
      if (match(minute, time % 60) && match(hour, Math.floor(time / 60) % 24)) hits.push(time);
    }
    assert.ok(hits.length >= 2);
    for (let i = 1; i < hits.length; i++) assert.ok(hits[i] - hits[i - 1] >= 5, option.cron);
  }
});

test('server policy rejects fast and unsupported cron schedules, including burst and second fields', () => {
  for (const cron of ['* * * * *', '*/1 * * * *', '*/2 * * * *', '*/3 * * * *', '*/4 * * * *', '*/7 * * * *', '0,1 * * * *', '* * * * * *', 'invalid']) {
    assert.throws(() => validateSettings({ CronSchedule_splunk: cron }), e => e.statusCode === 400);
    assert.equal(validSchedule(cron), false);
  }
  assert.doesNotThrow(() => validateSettings({ CronSchedule_splunk: '' }));
  assert.doesNotThrow(() => validateSettings({ SplunkIndex: 'action1_audit' }));
});

test('initial backfill is rejected before saving when outside the integer 1–720 range', () => {
  for (const value of [0, -1, 721, 7800, 1.5, '720.1', '7800', 'abc', ' ', true, false, [], {}, NaN, Infinity]) {
    assert.throws(() => validateSettings({ SplunkBackfillHours: value }), e => e.statusCode === 400 && /1 to 720/.test(e.message));
  }
  for (const value of [1, 720, '1', '720', '24', '', null]) assert.doesNotThrow(() => validateSettings({ SplunkBackfillHours: value }));
  assert.doesNotThrow(() => validateSettings({ SplunkIndex: 'action1_audit' }));
});

test('buffer settings reject invalid values before saving and accept boundaries or default', () => {
  for (const value of [0, -1, 100001, 1.5, '100001', '1.5', 'abc', ' ', true, false, [], {}, NaN, Infinity]) {
    assert.throws(() => validateSettings({ SplunkMaxPending: value }), e => e.statusCode === 400 && /1 to 100,000/.test(e.message));
  }
  for (const value of [1, 100000, 10000, '1', '100000', '10000', '', null]) assert.doesNotThrow(() => validateSettings({ SplunkMaxPending: value }));
});

test('migration defaults new installs and converts legacy fast schedules while preserving manual and supported settings', () => {
  const db = new DatabaseSync(':memory:');
  try {
    db.exec('CREATE TABLE settings(key TEXT PRIMARY KEY,value TEXT)');
    const sql = fs.readFileSync(path.join(__dirname, '../migrations/002_polling_interval.sql'), 'utf8');
    const read = () => db.prepare("SELECT value FROM settings WHERE key='CronSchedule_splunk'").get().value;
    db.exec(sql);assert.equal(read(), policy.defaultSchedule);
    for (const [before, after] of [['* * * * *', policy.defaultSchedule], ['*/2 * * * *', policy.defaultSchedule], ['', ''], ['*/5 * * * *', '*/5 * * * *'], ['0 * * * *', '0 * * * *']]) {
      db.prepare("UPDATE settings SET value=? WHERE key='CronSchedule_splunk'").run(before);db.exec(sql);assert.equal(read(), after);
    }
  } finally { db.close(); }
});
