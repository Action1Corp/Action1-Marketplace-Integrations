import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { buildConnectionPayload, cancelConnectionSecretReplacement, hasSavedConnection, hasUnsavedConnectionChanges, resolveConnectionMode, resolveConnectionFooterFeedback, saveConnectionSettings, shouldShowUnavailableProvider } from '../ui/connectionState.mjs';
const require = createRequire(import.meta.url);
const { actions } = require('../actions.js');

const keys = [
  'TicketingProvider_connectwise_psa_ApiRegion',
  'TicketingProvider_connectwise_psa_CustomServer',
  'TicketingProvider_connectwise_psa_CompanyId',
  'TicketingProvider_connectwise_psa_PublicApiKey',
  'TicketingProvider_connectwise_psa_PrivateApiKey'
];

const saved = {
  [keys[0]]: 'CUSTOM',
  [keys[1]]: 'https://api-staging.connectwisedev.com',
  [keys[2]]: 'action1_1',
  [keys[3]]: 'public-key',
  [keys[4]]: '***'
};
const provider = { providerId: 'connectwise-psa', available: true, contractMajor: 1, connectionSettingKeys: keys };

assert.equal(hasSavedConnection({ providerId: 'connectwise-psa', provider, savedSettings: saved, storedSecrets: { [keys[4]]: true } }), true);
assert.equal(hasSavedConnection({ providerId: 'connectwise-psa', provider, savedSettings: { ...saved, [keys[2]]: '' }, storedSecrets: { [keys[4]]: true } }), false);
assert.equal(resolveConnectionMode({ hasSavedConnection: false, expanded: true }), 'new');
assert.equal(resolveConnectionMode({ hasSavedConnection: true, expanded: false }), 'collapsed');
assert.equal(resolveConnectionMode({ hasSavedConnection: true, expanded: true }), 'editing');
assert.equal(shouldShowUnavailableProvider({ providerId: 'connectwise-psa', registry: { 'connectwise-psa': { available: true, contractMajor: 1 } } }), false);
assert.equal(shouldShowUnavailableProvider({ providerId: 'stale-provider', registry: { 'connectwise-psa': { available: true, contractMajor: 1 } } }), true);
const payload = buildConnectionPayload({ ...saved, TicketingProvider_connectwise_psa_ServiceBoardId: 'board-should-not-be-sent' }, keys);
assert.equal(payload.TicketingProvider_connectwise_psa_CustomServer, saved[keys[1]]);
assert.equal(payload._secretModes[keys[4]], 'stored');
assert.equal('TicketingProvider_connectwise_psa_ServiceBoardId' in payload, false);

const connectionProvider = { providerId: 'connectwise-psa', connectionSettingKeys: keys };
const changeOptions = { provider: connectionProvider, connectionSettingKeys: keys, sensitiveSettingKeys: new Set([keys[4]]), customServerKey: keys[1] };
assert.equal(hasUnsavedConnectionChanges({ settings: saved, savedSettings: saved, ...changeOptions }), false, 'unchanged saved connection starts clean');
assert.equal(hasUnsavedConnectionChanges({ settings: { ...saved, [keys[2]]: 'different-company' }, savedSettings: saved, ...changeOptions }), true, 'meaningful field edits enable Save');
assert.equal(hasUnsavedConnectionChanges({ settings: saved, savedSettings: saved, ...changeOptions }), false, 'restoring original values disables Save');
assert.equal(hasUnsavedConnectionChanges({ settings: { ...saved, [keys[1]]: 'api-staging.connectwisedev.com' }, savedSettings: saved, ...changeOptions }), false, 'equivalent Custom Server origins remain clean');
const noCustomSaved = { ...saved, [keys[0]]: 'NA' };
assert.equal(hasUnsavedConnectionChanges({ settings: { ...noCustomSaved, [keys[1]]: 'inactive-custom-value' }, savedSettings: noCustomSaved, ...changeOptions }), false, 'inactive Custom Server values do not enable Save');
assert.equal(hasUnsavedConnectionChanges({ settings: { ...saved, [keys[4]]: 'synthetic-private-key-replacement' }, savedSettings: saved, ...changeOptions }), true, 'private key replacement enables Save without comparing or rendering the secret');
const replacementDraft = { ...saved, [keys[4]]: 'synthetic-private-key-replacement' };
const cancelledReplacement = cancelConnectionSecretReplacement(replacementDraft, keys[4], true);
assert.equal(cancelledReplacement[keys[4]], '***', 'Cancel restores only the mask marker for an existing stored key');
assert.equal(saved[keys[4]], '***', 'Cancel does not mutate the saved settings snapshot');
assert.equal(hasUnsavedConnectionChanges({ settings: cancelledReplacement, savedSettings: saved, ...changeOptions }), false, 'canceling replacement restores the prior clean dirty state');
const unrelatedDirtyDraft = { ...replacementDraft, [keys[2]]: 'different-company' };
const cancelledDirtyReplacement = cancelConnectionSecretReplacement(unrelatedDirtyDraft, keys[4], true);
assert.equal(hasUnsavedConnectionChanges({ settings: cancelledDirtyReplacement, savedSettings: saved, ...changeOptions }), true, 'canceling replacement preserves unrelated dirty edits');
assert.equal(buildConnectionPayload(replacementDraft, keys, new Set([keys[4]]))[keys[4]], 'synthetic-private-key-replacement', 'explicit replacement remains included in the Save payload');
assert.deepEqual(cancelConnectionSecretReplacement(replacementDraft, keys[4], false), replacementDraft, 'Cancel leaves a non-stored key value alone');
assert.deepEqual(resolveConnectionFooterFeedback({ hasUnsavedChanges: false }), { showUnsavedChanges: false, saveMessage: '', isError: false }, 'clean footer has no save feedback');
assert.deepEqual(resolveConnectionFooterFeedback({ hasUnsavedChanges: true }), { showUnsavedChanges: true, saveMessage: '', isError: false }, 'dirty footer shows the unsaved indicator');
assert.deepEqual(resolveConnectionFooterFeedback({ saveMessage: 'Connection settings saved successfully.', hasUnsavedChanges: false }), { showUnsavedChanges: false, saveMessage: 'Connection settings saved successfully.', isError: false }, 'successful save feedback appears when clean');
assert.deepEqual(resolveConnectionFooterFeedback({ saveMessage: 'Connection settings saved successfully.', hasUnsavedChanges: true }), { showUnsavedChanges: true, saveMessage: '', isError: false }, 'a later edit hides stale save success and shows unsaved state');
assert.deepEqual(resolveConnectionFooterFeedback({ saveMessage: 'Unable to save connection settings.', hasUnsavedChanges: true }), { showUnsavedChanges: false, saveMessage: 'Unable to save connection settings.', isError: true }, 'save failure remains visible without duplicating dirty feedback');
assert.equal(resolveConnectionFooterFeedback({ saveMessage: 'Marketplace rejected this save.', hasUnsavedChanges: true }).isError, true, 'server errors without an expected keyword still receive error presentation');

let saveRequest;
const saveResult = await saveConnectionSettings(async (url, options) => {
  saveRequest = { url, options };
  return { ok: true, async json() { return { ok: true }; } };
}, { _integration: 'action1-ticketing', [keys[2]]: 'company-test-only' });
assert.equal(saveRequest.url, '/api/settings');
assert.equal(saveRequest.options.method, 'POST');
assert.deepEqual(JSON.parse(saveRequest.options.body), { _integration: 'action1-ticketing', [keys[2]]: 'company-test-only' });
assert.deepEqual(saveResult, { ok: true });
await assert.rejects(saveConnectionSettings(async () => ({ ok: false, async json() { return { message: 'settings rejected' }; } }), {}), /settings rejected/, 'failed persistence rejects so callers retain dirty state');

const probePaths = [];
const writes = [];
const logRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'action1-ticketing-custom-test-'));
const previousDataDir = process.env.DATA_DIR;
process.env.DATA_DIR = logRoot;
try {
  const customContext = {
    settings: {
      async get(key) {
        return key === keys[4] ? 'stored-private-key' : '';
      },
      async set(...args) {
        writes.push(args);
      }
    },
    http: async (request) => {
      probePaths.push(new URL(request.url).pathname);
      if (request.url.includes('/system/info')) return { status: 200, data: { version: 'synthetic' } };
      return { status: 200, data: [] };
    }
  };
  const customPayload = buildConnectionPayload({ ...saved, [keys[4]]: '***' }, keys);
  const result = await actions['validate-configuration'](customContext, {
    settings: customPayload,
    payload: { providerId: 'connectwise-psa' }
  });
  assert.equal(result.ok, true);
  assert.deepEqual(probePaths, [
    '/v4_6_release/apis/3.0/system/info',
    '/v4_6_release/apis/3.0/service/boards',
    '/v4_6_release/apis/3.0/company/companies'
  ]);
  assert.deepEqual(writes, []);
  const logText = fs.readFileSync(path.join(logRoot, 'action1-ticketing-logs', 'action1-ticketing-runtime.log'), 'utf8');
  assert(!logText.includes('stored-private-key'));
} finally {
  if (previousDataDir === undefined) delete process.env.DATA_DIR;
  else process.env.DATA_DIR = previousDataDir;
  fs.rmSync(logRoot, { recursive: true, force: true });
}

console.log('Connection state behavior tests passed.');
