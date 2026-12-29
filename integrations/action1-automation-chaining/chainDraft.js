const { normalizeSchedule, scheduleForEditing } = require('./schedule.mjs');

const { continuationLabels } = require('./runStatus.mjs');

function identifier(value) {
  if (typeof value !== 'string' || !value.trim() || value.length > 256) {
    throw new Error('Select a valid Action1 resource.');
  }
  return value.trim();
}

function ids(values) {
  if (!Array.isArray(values)) throw new Error('Select valid endpoint targets.');
  return [...new Set(values.map(identifier))];
}

function normalizeDraft(value = {}) {
  const name = typeof value.name === 'string' ? value.name.trim() : '';
  if (!name || name.length > 120) throw new Error('Enter a chain name of up to 120 characters.');
  const organizationId = identifier(value.organizationId);
  const organizationName = identifier(value.organizationName);
  if (['all', '.', '..'].includes(organizationId.toLowerCase())) throw new Error('Choose an Action1 organization.');
  if (!['all', 'selected'].includes(value.scope)) throw new Error('Choose an endpoint scope.');
  const groupIds = value.scope === 'all' ? [] : ids(value.groupIds);
  const endpointIds = value.scope === 'all' ? [] : ids(value.endpointIds);
  if (value.scope === 'selected' && !groupIds.length && !endpointIds.length) {
    throw new Error('Select at least one endpoint group or endpoint.');
  }
  if (!Array.isArray(value.steps) || value.steps.length < 2) {
    throw new Error('Add at least two automations.');
  }
  const steps = value.steps.map((step, index) => {
    const automationId = identifier(step?.automationId);
    const automationName = identifier(step?.automationName);
    if (index === value.steps.length - 1) return { automationId, automationName };
    if (!Object.hasOwn(continuationLabels, step.continueOn)) throw new Error('Choose when to continue.');
    const delayMinutes = step.delayMinutes === '' ? NaN : Number(step.delayMinutes);
    if (!Number.isSafeInteger(delayMinutes) || delayMinutes < 0 || step.delayMinutes == null) {
      throw new Error('Enter a delay in whole minutes or use 0 for no delay.');
    }
    return { automationId, automationName, continueOn: step.continueOn, delayMinutes };
  });
  const schedule = value.schedule?.start ? scheduleForEditing(value.schedule) : value.schedule;
  return { name, organizationId, organizationName, scope: value.scope, groupIds, endpointIds, steps,
    schedule: normalizeSchedule(schedule) };
}

module.exports = { normalizeDraft };
