const policy = require('./pollingPolicy.json');
const { parseEventTypes } = require('./eventTypes');
const allowed = new Set(['', ...policy.options.map(option => option.cron)]);
function validSchedule(value) {
  return allowed.has(String(value ?? policy.defaultSchedule).trim());
}
// Pure pre-save validation; no credentials, database writes or network calls.
function validateSettings(changes) {
  if (Object.hasOwn(changes, 'SplunkEventTypes')) parseEventTypes(changes.SplunkEventTypes);
  if (Object.hasOwn(changes, 'SplunkMaxPending')) {
    const raw = changes.SplunkMaxPending;
    const value = typeof raw === 'string' || typeof raw === 'number' ? Number(raw) : NaN;
    if (raw != null && raw !== '' && (!Number.isInteger(value) || value < 1 || value > 100000)) {
      const error = new Error('Maximum buffered events must be a whole number from 1 to 100,000. Leave it blank to use 10,000.');
      error.statusCode = 400;
      throw error;
    }
  }
  if (Object.hasOwn(changes, 'SplunkBackfillHours')) {
    const raw = changes.SplunkBackfillHours;
    const value = typeof raw === 'string' || typeof raw === 'number' ? Number(raw) : NaN;
    if (raw != null && raw !== '' && (!Number.isInteger(value) || value < 1 || value > 720)) {
      const error = new Error('Initial backfill must be a whole number from 1 to 720 hours. Leave it blank to use 720 hours.');
      error.statusCode = 400;
      throw error;
    }
  }
  if (Object.hasOwn(changes, 'CronSchedule_splunk') && !validSchedule(changes.CronSchedule_splunk)) {
    const error = new Error('Choose a supported Splunk polling interval of at least 5 minutes, or Manual only. The default is 15 minutes.');
    error.statusCode = 400;
    throw error;
  }
}
module.exports = { validSchedule, validateSettings };
