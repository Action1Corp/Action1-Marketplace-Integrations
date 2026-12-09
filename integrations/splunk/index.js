const { sync, status, validate, forwardingEnabled } = require('./pipeline');
const { validSchedule, validateSettings } = require('./polling');
const { listOrganizations } = require('./organizations');
async function canRunScheduledSync(context) {
  if (!(await forwardingEnabled(context))) return false;
  const stored = await context.settings.get('CronSchedule_splunk');
  const schedule = stored == null ? undefined : String(stored).trim();
  if (schedule === '' || !validSchedule(schedule)) return false;
  const state = await status(context);
  return state.forwarding_enabled === true && !(state.lease_until > Date.now()) && (!state.initial_backfill_pending || !(state.initial_backfill_retry_at > Date.now()));
}
module.exports = {
  validateSettings,
  canRunScheduledSync,
  needsContinuousSync: async context => {
    if (!(await canRunScheduledSync(context))) return false;
    const state = await status(context);
    return state.initial_backfill_pending === true && !state.warning;
  },
  actions: {
    'validate-configuration': validate,
    sync,
    'pipeline-status': status,
    'list-organizations': listOrganizations
  }
};
