import assert from 'node:assert/strict';
import { deriveSyncCurrentStatus, isRunNowDisabled, isSchedulerDraftDirty } from '../ui/syncUiState.mjs';

assert.equal(deriveSyncCurrentStatus({ historyLoaded: false }), 'Unavailable');
assert.equal(deriveSyncCurrentStatus({ historyLoaded: true, latestRun: null }), 'Not started');
assert.equal(deriveSyncCurrentStatus({ historyLoaded: true, latestRun: { status: 'Running' } }), 'Running');
assert.equal(deriveSyncCurrentStatus({ historyLoaded: true, latestRun: { status: 'Success' } }), 'Idle');
assert.equal(deriveSyncCurrentStatus({ historyLoaded: true, latestRun: { status: 'Failed' } }), 'Idle');
assert.equal(isRunNowDisabled({ supportsSync: true, historyLoaded: true, currentStatus: 'Idle', runningSync: false }), false);
assert.equal(isRunNowDisabled({ supportsSync: true, historyLoaded: true, currentStatus: 'Running', runningSync: false }), true);
assert.equal(isRunNowDisabled({ supportsSync: false, historyLoaded: true, currentStatus: 'Idle', runningSync: false }), true);
assert.equal(isRunNowDisabled({ supportsSync: true, historyLoaded: true, currentStatus: 'Idle', runningSync: true }), true);

const savedSchedule = { enabled: false, intervalHours: '24', timezone: 'UTC' };
const savedForm = { enabled: false, intervalHours: '24', timezone: 'UTC' };
assert.equal(isSchedulerDraftDirty({ draft: savedForm, saved: savedSchedule, savedTimezone: 'UTC' }), false);
assert.equal(isSchedulerDraftDirty({ draft: { ...savedForm, enabled: true }, saved: savedSchedule, savedTimezone: 'UTC' }), true);
assert.equal(isSchedulerDraftDirty({ draft: { ...savedForm, intervalHours: '6' }, saved: savedSchedule, savedTimezone: 'UTC' }), true);
assert.equal(isSchedulerDraftDirty({ draft: { ...savedForm, timezone: 'America/Los_Angeles' }, saved: savedSchedule, savedTimezone: 'UTC' }), true);
console.log('Sync UI state behavior tests passed.');
