import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { buildConnectionPayload, hasSavedConnection, resolveConnectionMode, shouldShowUnavailableProvider } from '../ui/connectionState.mjs';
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
