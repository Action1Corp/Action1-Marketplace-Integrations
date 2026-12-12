export function deriveSyncCurrentStatus({ historyLoaded = false, latestRun = null } = {}) {
  if (!historyLoaded) return 'Unavailable';
  if (!latestRun) return 'Not started';
  const status = String(latestRun.status || '').trim().toLowerCase();
  return status === 'running' || status === 'in progress' ? 'Running' : 'Idle';
}

export function isRunNowDisabled({ supportsSync = false, historyLoaded = false, currentStatus = 'Unavailable', runningSync = false } = {}) {
  return !supportsSync || !historyLoaded || currentStatus === 'Running' || runningSync;
}

export function isSchedulerDraftDirty({ draft = {}, saved = {}, savedTimezone = '' } = {}) {
  return draft.enabled !== saved.enabled
    || draft.intervalHours !== saved.intervalHours
    || String(draft.timezone || '') !== String(savedTimezone || '');
}
