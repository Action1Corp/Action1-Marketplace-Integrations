import assert from 'node:assert/strict';
import {
  buildConnectionSettingsPayload,
  buildSettingsSettingsPayload,
  normalizeCustomServerInput
} from '../ui/settingsSavePayload.mjs';

const connectionKeys = [
  'TicketingProvider_connectwise_psa_ApiRegion',
  'TicketingProvider_connectwise_psa_CustomServer',
  'TicketingProvider_connectwise_psa_CompanyId',
  'TicketingProvider_connectwise_psa_PublicApiKey',
  'TicketingProvider_connectwise_psa_PrivateApiKey'
];
const privateKey = connectionKeys[4];
const secretKeys = new Set([privateKey]);

const schema = [
  { key: 'TicketingActiveProvider', type: 'text' },
  { key: 'TicketingProvider_connectwise_psa_ApiRegion', type: 'text' },
  { key: 'TicketingProvider_connectwise_psa_CustomServer', type: 'text' },
  { key: 'TicketingProvider_connectwise_psa_CompanyId', type: 'text' },
  { key: 'TicketingProvider_connectwise_psa_PublicApiKey', type: 'text' },
  { key: privateKey, type: 'secret' },
  { key: 'TicketingProvider_connectwise_psa_ServiceBoardId', type: 'text' },
  { key: 'TicketingProvider_connectwise_psa_AdditionalRoutings', type: 'text' },
  { key: 'TicketingProvider_connectwise_psa_BoardClosedStatusRules', type: 'text' },
  { key: 'TicketingProvider_connectwise_psa_TicketContentUpdateMode', type: 'select', defaultValue: 'replace-original-description' },
  { key: 'TicketingOfflineEnabled', type: 'checkbox' },
  { key: 'TicketingVulnerabilitySeverities', type: 'text', defaultValue: 'CRITICAL,HIGH', emptySelectionMarkerKey: 'TicketingVulnerabilitySeveritiesExplicit' },
  { key: 'TicketingVulnerabilitySeveritiesExplicit', type: 'checkbox' },
  { key: 'TicketingDiagnosticLoggingEnabled', type: 'checkbox' }
];

const serialize = (setting, settings) => {
  const value = settings[setting.key] ?? setting.defaultValue ?? '';
  if (setting.type === 'checkbox') return ['true', '1', 'yes', 'on'].includes(String(value).toLowerCase()) ? 'true' : 'false';
  return String(value);
};

const connectWiseSettingsKeys = [
  ...connectionKeys,
  'TicketingProvider_connectwise_psa_ServiceBoardId',
  'TicketingProvider_connectwise_psa_AdditionalRoutings',
  'TicketingProvider_connectwise_psa_BoardClosedStatusRules',
  'TicketingProvider_connectwise_psa_TicketContentUpdateMode'
];

const state = {
  TicketingActiveProvider: 'connectwise-psa',
  [connectionKeys[0]]: 'NA',
  [connectionKeys[1]]: 'stale.example.test',
  [connectionKeys[2]]: 'company-1',
  [connectionKeys[3]]: 'public-key-1',
  [privateKey]: '***',
  TicketingProvider_connectwise_psa_ServiceBoardId: 'board-1',
  TicketingProvider_connectwise_psa_AdditionalRoutings: '[{"boardId":"board-2"}]',
  TicketingProvider_connectwise_psa_BoardClosedStatusRules: '{"board-1":["4"]}',
  TicketingProvider_connectwise_psa_TicketContentUpdateMode: 'append-new-note',
  TicketingOfflineEnabled: 'false',
  TicketingVulnerabilitySeverities: '',
  TicketingVulnerabilitySeveritiesExplicit: 'true',
  TicketingDiagnosticLoggingEnabled: 'true',
  UnrelatedMarketplaceSetting: 'keep-me'
};

const connectionPayload = buildConnectionSettingsPayload({
  settings: state,
  connectionSettingKeys: connectionKeys,
  sensitiveSettingKeys: secretKeys,
  secretMask: '***',
  integration: 'action1-ticketing',
  customServerKey: connectionKeys[1]
});
assert.deepEqual(connectionPayload, {
  _integration: 'action1-ticketing',
  [connectionKeys[0]]: 'NA',
  [connectionKeys[2]]: 'company-1',
  [connectionKeys[3]]: 'public-key-1'
}, 'Connection Save submits only Connection-owned values and omits unchanged secrets and inactive Custom Server');
assert(!JSON.stringify(connectionPayload).includes('***'), 'Connection Save never sends the secret display mask');
assert(!Object.hasOwn(connectionPayload, 'TicketingActiveProvider'), 'Connection Save never activates a provider');

const replacementPayload = buildConnectionSettingsPayload({
  settings: { ...state, [connectionKeys[0]]: 'CUSTOM', [connectionKeys[1]]: '  api-staging.connectwisedev.com  ', [privateKey]: 'replacement-secret' },
  connectionSettingKeys: connectionKeys,
  sensitiveSettingKeys: secretKeys,
  secretMask: '***',
  integration: 'action1-ticketing',
  customServerKey: connectionKeys[1]
});
assert.equal(replacementPayload[connectionKeys[1]], 'https://api-staging.connectwisedev.com');
assert.equal(replacementPayload[privateKey], 'replacement-secret');
assert(!JSON.stringify(replacementPayload).includes('TicketingOfflineEnabled'));

const settingsPayload = buildSettingsSettingsPayload({
  settings: state,
  settingsSchema: schema,
  providerSettingsKeys: connectWiseSettingsKeys,
  connectionSettingKeys: connectionKeys,
  sensitiveSettingKeys: secretKeys,
  integration: 'action1-ticketing',
  serializeSettingValue: serialize
});
assert.deepEqual(settingsPayload, {
  _integration: 'action1-ticketing',
  TicketingProvider_connectwise_psa_ServiceBoardId: 'board-1',
  TicketingProvider_connectwise_psa_AdditionalRoutings: '[{"boardId":"board-2"}]',
  TicketingProvider_connectwise_psa_BoardClosedStatusRules: '{"board-1":["4"]}',
  TicketingProvider_connectwise_psa_TicketContentUpdateMode: 'append-new-note',
  TicketingOfflineEnabled: 'false',
  TicketingVulnerabilitySeverities: '',
  TicketingVulnerabilitySeveritiesExplicit: 'true',
  TicketingDiagnosticLoggingEnabled: 'true'
}, 'Settings Save includes routing/shared values but excludes connection, provider activation, and secrets');

assert.equal(normalizeCustomServerInput(' api-staging.connectwisedev.com '), 'https://api-staging.connectwisedev.com');
assert.equal(normalizeCustomServerInput('https://psa.example.test/'), 'https://psa.example.test');
for (const unsafe of [
  'http://psa.example.test',
  'https://user:password@psa.example.test',
  'https://psa.example.test/path',
  'https://psa.example.test/?q=1',
  'https://psa.example.test/#fragment',
  'https://localhost'
]) assert.throws(() => normalizeCustomServerInput(unsafe), undefined, `${unsafe} must be rejected`);

console.log('Settings Save payload behavior tests passed.');
